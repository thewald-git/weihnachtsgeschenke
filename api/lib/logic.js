'use strict';
/*
 * Geschenke-Runde: gesamte Fachlogik, unabhängig von Azure.
 * handle(req, store, now) -> { status, body }
 *
 * Sicherheitsmodell (kein Login):
 *  - Zugang nur über unratbare Tokens (je Teilnehmer ein Link).
 *  - Der Server liefert nie Ideen für die eigene Person aus (Überraschung).
 *  - Einzelne Stimmen anderer werden nie ausgeliefert, nur Summen pro Idee.
 *  - Abstimmung ist einmalig und endgültig.
 */
const crypto = require('crypto');

const POINTS = 10; // Punkte, die jeder pro beschenkter Person verteilt
const LIM = { occasion: 80, budget: 40, name: 40, title: 120, desc: 600, perTarget: 5, ideasTotal: 400, minP: 3, maxP: 12, ttlDays: 120 };
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type, x-token',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
};

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = (m) => new HttpError(400, m);

const rnd = (n) => crypto.randomBytes(n).toString('base64url');
function str(v, max, field, required) {
  const s = (typeof v === 'string' ? v : '').trim().replace(/\s+/g, ' ');
  if (required && !s) throw bad(field + ' fehlt.');
  if (s.length > max) throw bad(field + ' ist zu lang (max. ' + max + ' Zeichen).');
  return s;
}
function text(v, max, field) { // behält Zeilenumbrüche
  const s = (typeof v === 'string' ? v : '').trim();
  if (s.length > max) throw bad(field + ' ist zu lang (max. ' + max + ' Zeichen).');
  return s;
}
function iso(v, field) {
  const t = Date.parse(v);
  if (!v || Number.isNaN(t)) throw bad(field + ' ist kein gültiges Datum.');
  return new Date(t).toISOString();
}
function safeEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/* ---------- Phasen ---------- */
function phaseOf(ev, now) {
  const t = now.getTime();
  const allVoted = ev.participants.length > 0 && ev.participants.every((p) => ev.votes[p.id]);
  if (ev.votingClosedAt || t >= Date.parse(ev.resultDate) || allVoted) return 'results';
  if (ev.ideasClosedAt || t >= Date.parse(ev.phase1End)) return 'voting';
  return 'ideas';
}
const rateableFor = (ev, pid) => ev.ideas.filter((i) => i.to !== pid && i.a !== pid);

function totals(ev) {
  const sum = {};
  for (const v of Object.values(ev.votes)) for (const [id, pts] of Object.entries(v.alloc)) sum[id] = (sum[id] || 0) + pts;
  return sum;
}

/* ---------- Sicht für eine Person ---------- */
function view(ev, me, now) {
  const phase = phaseOf(ev, now);
  const sum = totals(ev);
  const mine = ev.votes[me.id];
  const showOwn = phase === 'results' && !ev.surprise;
  const ideas = ev.ideas
    .filter((i) => i.to !== me.id || showOwn)
    .map((i) => ({
      id: i.id, to: i.to, a: i.a, title: i.title, desc: i.desc, mine: i.a === me.id,
      total: phase === 'ideas' ? undefined : sum[i.id] || 0,
      my: mine ? mine.alloc[i.id] || 0 : undefined,
    }));
  const out = {
    id: ev.id, occasion: ev.occasion, budget: ev.budget, surprise: ev.surprise, points: POINTS,
    phase, phase1End: ev.phase1End, resultDate: ev.resultDate, now: now.toISOString(),
    participants: ev.participants.map((p) => ({ id: p.id, name: p.name })),
    voterCount: Object.keys(ev.votes).length,
    me: { id: me.id, name: me.name, named: !!me.named, voted: !!mine, isAdmin: !!me.admin },
    ideas,
  };
  if (me.admin) {
    out.admin = {
      participants: ev.participants.map((p) => ({
        id: p.id, name: p.name, token: p.token, named: !!p.named,
        ideaCount: ev.ideas.filter((i) => i.a === p.id).length, voted: !!ev.votes[p.id],
      })),
    };
  }
  return out;
}

/* ---------- Zugriff und Schreiben mit Konfliktbehandlung ---------- */
function authenticate(ev, token) {
  if (!token) throw new HttpError(401, 'Link ungültig.');
  const p = ev.participants.find((x) => safeEq(x.token, token));
  if (!p) throw new HttpError(401, 'Link ungültig.');
  return p;
}
async function load(store, id) {
  const { doc, etag } = await store.get(id);
  if (!doc) throw new HttpError(404, 'Runde nicht gefunden.');
  return { doc, etag };
}
async function mutate(store, id, token, now, fn) {
  for (let attempt = 0; attempt < 12; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, Math.random() * 15 * attempt));
    const { doc, etag } = await load(store, id);
    const me = authenticate(doc, token);
    fn(doc, me, phaseOf(doc, now));
    doc.ttl = LIM.ttlDays * 86400;
    if (await store.put(doc, etag)) return view(doc, me, now);
  }
  throw new HttpError(409, 'Gerade zu viel los, bitte nochmal versuchen.');
}

/* ---------- Aktionen ---------- */
async function create(body, store, now) {
  const occasion = str(body.occasion, LIM.occasion, 'Anlass', true);
  const budget = str(body.budget, LIM.budget, 'Budget', false);
  const adminName = str(body.adminName, LIM.name, 'Dein Name', true);
  const count = Number(body.count);
  if (!Number.isInteger(count) || count < LIM.minP || count > LIM.maxP) throw bad('Teilnehmerzahl muss zwischen ' + LIM.minP + ' und ' + LIM.maxP + ' liegen.');
  const resultDate = iso(body.resultDate, 'Zieldatum');
  const phase1End = iso(body.phase1End, 'Ende der Ideenphase');
  const t = now.getTime();
  if (Date.parse(phase1End) <= t) throw bad('Das Ende der Ideenphase muss in der Zukunft liegen.');
  if (Date.parse(resultDate) <= Date.parse(phase1End)) throw bad('Das Zieldatum muss nach dem Ende der Ideenphase liegen.');
  if (Date.parse(resultDate) > t + 400 * 864e5) throw bad('Das Zieldatum liegt zu weit in der Zukunft.');
  const names = (Array.isArray(body.names) ? body.names : []).map((n) => str(n, LIM.name, 'Name', false)).filter(Boolean);
  if (names.length > count - 1) throw bad('Es sind mehr Namen als Teilnehmer angegeben.');
  const participants = [];
  for (let i = 0; i < count; i++) {
    const given = i === 0 ? adminName : names[i - 1];
    participants.push({ id: 'p' + (i + 1), name: given || 'Teilnehmer ' + (i + 1), named: !!given, token: rnd(16), admin: i === 0 });
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const ev = {
      id: rnd(6), occasion, budget, surprise: body.surprise !== false,
      created: now.toISOString(), phase1End, resultDate, ideasClosedAt: null, votingClosedAt: null,
      participants, ideas: [], votes: {}, ttl: LIM.ttlDays * 86400,
    };
    if (await store.put(ev, null)) return { status: 201, body: { eventId: ev.id, ...view(ev, participants[0], now) } };
  }
  throw new HttpError(500, 'Konnte keine Runde anlegen.');
}

function addIdea(body, ev, me, phase) {
  if (phase !== 'ideas') throw new HttpError(409, 'Die Ideenphase ist beendet.');
  const to = ev.participants.find((p) => p.id === body.to);
  if (!to || to.id === me.id) throw bad('Ungültige beschenkte Person.');
  const title = str(body.title, LIM.title, 'Idee', true);
  const desc = text(body.desc, LIM.desc, 'Beschreibung');
  if (ev.ideas.length >= LIM.ideasTotal) throw bad('Zu viele Ideen in dieser Runde.');
  if (ev.ideas.filter((i) => i.a === me.id && i.to === to.id).length >= LIM.perTarget) throw bad('Maximal ' + LIM.perTarget + ' Ideen pro Person.');
  ev.ideas.push({ id: rnd(6), a: me.id, to: to.id, title, desc, at: Date.now() });
}

function vote(body, ev, me, phase) {
  if (phase !== 'voting') throw new HttpError(409, phase === 'ideas' ? 'Die Bewertung hat noch nicht begonnen.' : 'Die Bewertung ist beendet.');
  if (ev.votes[me.id]) throw new HttpError(409, 'Du hast schon bewertet. Das geht nur einmal.');
  const alloc = body && typeof body.alloc === 'object' && body.alloc ? body.alloc : {};
  const ok = new Map(rateableFor(ev, me.id).map((i) => [i.id, i]));
  const clean = {};
  const perTarget = {};
  for (const [id, raw] of Object.entries(alloc)) {
    const i = ok.get(id);
    if (!i) throw bad('Eine Idee kann nicht bewertet werden.');
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0 || n > POINTS) throw bad('Ungültige Punktzahl.');
    if (n > 0) { clean[id] = n; perTarget[i.to] = (perTarget[i.to] || 0) + n; }
  }
  const targets = new Set([...ok.values()].map((i) => i.to));
  for (const t of targets) {
    if ((perTarget[t] || 0) !== POINTS) {
      const name = (ev.participants.find((p) => p.id === t) || {}).name;
      throw bad('Für ' + name + ' müssen genau ' + POINTS + ' Punkte verteilt werden.');
    }
  }
  ev.votes[me.id] = { at: Date.now(), alloc: clean };
}

function adminAction(body, ev, me, phase, now) {
  if (!me.admin) throw new HttpError(403, 'Nur der Organisator darf das.');
  const a = body.action;
  if (a === 'endIdeas') {
    if (phase !== 'ideas') throw new HttpError(409, 'Die Ideenphase läuft nicht mehr.');
    ev.ideasClosedAt = now.toISOString();
  } else if (a === 'endVoting') {
    if (phase !== 'voting') throw new HttpError(409, 'Die Bewertung läuft gerade nicht.');
    ev.votingClosedAt = now.toISOString();
  } else if (a === 'setDates') {
    if (phase === 'results') throw new HttpError(409, 'Die Runde ist abgeschlossen.');
    const res = body.resultDate ? iso(body.resultDate, 'Zieldatum') : ev.resultDate;
    const p1 = body.phase1End ? iso(body.phase1End, 'Ende der Ideenphase') : ev.phase1End;
    if (phase === 'ideas' && Date.parse(p1) <= now.getTime()) throw bad('Das Ende der Ideenphase muss in der Zukunft liegen.');
    if (Date.parse(res) <= now.getTime()) throw bad('Das Zieldatum muss in der Zukunft liegen.');
    if (phase === 'ideas' && Date.parse(res) <= Date.parse(p1)) throw bad('Das Zieldatum muss nach dem Ende der Ideenphase liegen.');
    if (Date.parse(res) > now.getTime() + 400 * 864e5) throw bad('Das Zieldatum liegt zu weit in der Zukunft.');
    if (phase === 'ideas') ev.phase1End = p1;
    ev.resultDate = res;
  } else throw bad('Unbekannte Aktion.');
}

/* ---------- Routing ---------- */
async function handle(req, store, now) {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return { status: 204, body: null };
  try {
    const parts = String(req.path || '').split('?')[0].split('/').filter(Boolean);
    const token = (req.headers && (req.headers['x-token'] || req.headers['X-Token'])) || (req.query && req.query.t) || '';
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (parts[0] !== 'events') throw new HttpError(404, 'Nicht gefunden.');
    if (parts.length === 1 && method === 'POST') return await create(body, store, now);
    const id = parts[1];
    if (!id) throw new HttpError(404, 'Nicht gefunden.');
    if (parts.length === 2 && method === 'GET') {
      const { doc } = await load(store, id);
      return { status: 200, body: view(doc, authenticate(doc, token), now) };
    }
    const done = async (fn) => ({ status: 200, body: await mutate(store, id, token, now, fn) });
    if (parts[2] === 'me' && method === 'POST') {
      return await done((ev, me) => {
        if (phaseOf(ev, now) === 'results') throw new HttpError(409, 'Die Runde ist abgeschlossen.');
        me.name = str(body.name, LIM.name, 'Name', true); me.named = true;
        const same = ev.participants.map((p) => p.id === me.id ? me : p); ev.participants = same;
      });
    }
    if (parts[2] === 'ideas' && parts.length === 3 && method === 'POST') return await done((ev, me, ph) => addIdea(body, ev, me, ph));
    if (parts[2] === 'ideas' && parts.length === 4 && method === 'DELETE') {
      return await done((ev, me, ph) => {
        if (ph !== 'ideas') throw new HttpError(409, 'Die Ideenphase ist beendet.');
        const i = ev.ideas.find((x) => x.id === parts[3]);
        if (!i || i.a !== me.id) throw new HttpError(404, 'Idee nicht gefunden.');
        ev.ideas = ev.ideas.filter((x) => x.id !== i.id);
      });
    }
    if (parts[2] === 'vote' && method === 'POST') return await done((ev, me, ph) => vote(body, ev, me, ph));
    if (parts[2] === 'admin' && method === 'POST') return await done((ev, me, ph) => adminAction(body, ev, me, ph, now));
    throw new HttpError(404, 'Nicht gefunden.');
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, body: { error: e.message } };
    console.error(e);
    return { status: 500, body: { error: 'Interner Fehler.' } };
  }
}

module.exports = { handle, phaseOf, POINTS, LIM, CORS };
