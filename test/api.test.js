'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { handle, POINTS } = require('../api/lib/logic');
const memoryStore = require('../api/lib/store-memory');

const D = 864e5;
const T0 = new Date('2026-12-14T10:00:00Z');
const at = (days) => new Date(T0.getTime() + days * D);

async function call(store, now, method, path, token, body) {
  return handle({ method, path, headers: token ? { 'x-token': token } : {}, body }, store, now);
}
async function setup(extra) {
  const store = memoryStore();
  const r = await call(store, T0, 'POST', '/events', null, {
    occasion: 'Weihnachten', budget: 'bis 50 €', count: 4, adminName: 'Thilo',
    names: ['Anica', 'Opa'], resultDate: at(10).toISOString(), phase1End: at(5).toISOString(), ...extra,
  });
  assert.equal(r.status, 201);
  const tok = {}; // id -> token
  for (const p of r.body.admin.participants) tok[p.id] = p.token;
  return { store, ev: r.body.eventId, tok, created: r.body };
}
const idea = (s, now, p, to, title, desc) => call(s.store, now, 'POST', `/events/${s.ev}/ideas`, s.tok[p], { to, title, desc });
const get = (s, now, p) => call(s.store, now, 'GET', `/events/${s.ev}`, s.tok[p]);

test('Runde anlegen: Teilnehmer, Namen, Admin', async () => {
  const s = await setup();
  assert.equal(s.created.participants.length, 4);
  assert.deepEqual(s.created.participants.map((p) => p.name), ['Thilo', 'Anica', 'Opa', 'Teilnehmer 4']);
  assert.equal(s.created.me.isAdmin, true);
  assert.equal(s.created.phase, 'ideas');
  assert.equal(new Set(Object.values(s.tok)).size, 4);
});

test('Anlegen validiert Eingaben', async () => {
  const store = memoryStore();
  const base = { occasion: 'X', count: 4, adminName: 'A', resultDate: at(10).toISOString(), phase1End: at(5).toISOString() };
  for (const bad of [{ count: 2 }, { count: 13 }, { occasion: '' }, { adminName: '' }, { phase1End: at(-1).toISOString() }, { resultDate: at(3).toISOString() }, { resultDate: 'quatsch' }]) {
    const r = await call(store, T0, 'POST', '/events', null, { ...base, ...bad });
    assert.equal(r.status, 400, JSON.stringify(bad));
  }
});

test('Zugriff nur mit gültigem Token', async () => {
  const s = await setup();
  assert.equal((await call(s.store, T0, 'GET', `/events/${s.ev}`)).status, 401);
  assert.equal((await call(s.store, T0, 'GET', `/events/${s.ev}`, 'falsch')).status, 401);
  assert.equal((await call(s.store, T0, 'GET', `/events/nope`, s.tok.p1)).status, 404);
});

test('Ideenphase: eigene Ideen für andere, nie für sich selbst; Ideen anderer sichtbar', async () => {
  const s = await setup();
  assert.equal((await idea(s, T0, 'p1', 'p1', 'Selbst', '')).status, 400);
  assert.equal((await idea(s, T0, 'p1', 'p2', '   ', '')).status, 400);
  assert.equal((await idea(s, T0, 'p1', 'p2', 'Buch', 'Krimi')).status, 200);
  await idea(s, T0, 'p3', 'p2', 'Schal', '');
  await idea(s, T0, 'p2', 'p3', 'Wein', '');
  const p4 = (await get(s, T0, 'p4')).body;           // Dritte sehen alles außer für sich
  assert.equal(p4.ideas.length, 3);
  const p2 = (await get(s, T0, 'p2')).body;           // p2 sieht nichts für p2
  assert.deepEqual(p2.ideas.map((i) => i.title), ['Wein']);
  assert.ok(p2.ideas.every((i) => i.to !== 'p2'));
  assert.equal(p4.ideas[0].total, undefined);          // keine Punkte in Phase 1
});

test('Limits pro Person und Löschen nur eigener Ideen', async () => {
  const s = await setup();
  for (let i = 0; i < 5; i++) assert.equal((await idea(s, T0, 'p1', 'p2', 'I' + i, '')).status, 200);
  assert.equal((await idea(s, T0, 'p1', 'p2', 'zu viel', '')).status, 400);
  const id = (await get(s, T0, 'p1')).body.ideas[0].id;
  assert.equal((await call(s.store, T0, 'DELETE', `/events/${s.ev}/ideas/${id}`, s.tok.p3)).status, 404);
  assert.equal((await call(s.store, T0, 'DELETE', `/events/${s.ev}/ideas/${id}`, s.tok.p1)).status, 200);
  assert.equal((await get(s, T0, 'p1')).body.ideas.length, 4);
});

test('Zeitgesteuerter Wechsel in Phase 2; danach keine Ideen mehr', async () => {
  const s = await setup();
  await idea(s, T0, 'p1', 'p2', 'Buch', '');
  assert.equal((await get(s, at(4.9), 'p1')).body.phase, 'ideas');
  assert.equal((await get(s, at(5.1), 'p1')).body.phase, 'voting');
  assert.equal((await idea(s, at(5.1), 'p1', 'p2', 'Zu spät', '')).status, 409);
  assert.equal((await call(s.store, at(5.1), 'POST', `/events/${s.ev}/vote`, s.tok.p3, { alloc: {} })).status, 400); // p3 hätte etwas zu bewerten
  assert.equal((await call(s.store, at(5.1), 'POST', `/events/${s.ev}/vote`, s.tok.p1, { alloc: {} })).status, 200); // p1 hat nichts zu bewerten
});

async function votingSetup() {
  // p1->p2: A; p3->p2: B; p4->p2: C; p1->p3: D; p2->p3: E; p4->p3: F
  const s = await setup();
  const ids = {};
  const add = async (key, a, to, title) => { const r = await idea(s, T0, a, to, title, ''); ids[key] = r.body.ideas.find((i) => i.title === title).id; };
  await add('A', 'p1', 'p2', 'A'); await add('B', 'p3', 'p2', 'B'); await add('C', 'p4', 'p2', 'C');
  await add('D', 'p1', 'p3', 'D'); await add('E', 'p2', 'p3', 'E'); await add('F', 'p4', 'p3', 'F');
  return { s, ids };
}
const V = at(6);

test('Bewertung: exakt 10 Punkte je beschenkter Person, eigene Ideen und Ideen für sich nicht bewertbar', async () => {
  const { s, ids } = await votingSetup();
  const vote = (p, alloc) => call(s.store, V, 'POST', `/events/${s.ev}/vote`, s.tok[p], { alloc });
  // p1: darf B,C (für p2) und E,F (für p3) bewerten, nicht A,D (eigene)
  assert.equal((await vote('p1', { [ids.A]: 10, [ids.E]: 10 })).status, 400);                       // eigene Idee
  assert.equal((await vote('p1', { [ids.B]: 5, [ids.E]: 10 })).status, 400);                         // nur 5 für p2
  assert.equal((await vote('p1', { [ids.B]: 6, [ids.C]: 5, [ids.E]: 10 })).status, 400);             // 11 für p2
  assert.equal((await vote('p1', { [ids.B]: -1, [ids.C]: 11, [ids.E]: 10 })).status, 400);
  assert.equal((await vote('p1', { [ids.B]: 1.5, [ids.C]: 8.5, [ids.E]: 10 })).status, 400);
  assert.equal((await vote('p1', { [ids.B]: 7, [ids.C]: 3, [ids.E]: 4, [ids.F]: 6 })).status, 200);
  // einmalig
  const again = await vote('p1', { [ids.B]: 7, [ids.C]: 3, [ids.E]: 4, [ids.F]: 6 });
  assert.equal(again.status, 409);
  // p2 darf Ideen für sich nicht bewerten (A ist für p2)
  assert.equal((await vote('p2', { [ids.A]: 10, [ids.D]: 10 })).status, 400);
});

test('Echtzeit-Summen sichtbar, einzelne Stimmen anderer nie', async () => {
  const { s, ids } = await votingSetup();
  const vote = (p, alloc) => call(s.store, V, 'POST', `/events/${s.ev}/vote`, s.tok[p], { alloc });
  await vote('p1', { [ids.B]: 7, [ids.C]: 3, [ids.E]: 4, [ids.F]: 6 });
  await vote('p4', { [ids.A]: 2, [ids.B]: 8, [ids.D]: 10 });
  const p3 = (await get({ ...s }, V, 'p3')).body;
  const byTitle = Object.fromEntries(p3.ideas.map((i) => [i.title, i]));
  assert.equal(byTitle.B.total, 15);     // 7 + 8
  assert.equal(byTitle.C.total, 3);
  assert.equal(byTitle.A.total, 2);
  assert.equal(byTitle.D, undefined);    // D ist für p3: unsichtbar
  assert.equal(byTitle.A.my, undefined); // p3 hat noch nicht gewählt
  assert.equal(p3.voterCount, 2);
  const raw = JSON.stringify(p3);
  assert.ok(!raw.includes('"alloc"') && !raw.includes('"votes"'));
  // p1 sieht nur die eigene Verteilung
  const p1 = (await get(s, V, 'p1')).body;
  assert.equal(p1.me.voted, true);
  assert.equal(Object.fromEntries(p1.ideas.map((i) => [i.title, i.my])).B, 7);
  assert.equal(p1.admin.participants.find((p) => p.id === 'p4').voted, true); // Admin sieht nur "hat gewählt"
  assert.ok(!JSON.stringify(p1.admin).includes('"alloc"'));
});

test('Nicht-Admins bekommen keine Tokens', async () => {
  const s = await setup();
  const v = (await get(s, T0, 'p2')).body;
  assert.equal(v.admin, undefined);
  assert.ok(!JSON.stringify(v).includes(s.tok.p1));
  assert.ok(!JSON.stringify(v).includes(s.tok.p3));
});

const ALL = (ids) => ({
  p1: { [ids.B]: 7, [ids.C]: 3, [ids.E]: 4, [ids.F]: 6 },
  p2: { [ids.D]: 4, [ids.F]: 6 },
  p3: { [ids.A]: 5, [ids.C]: 5 },
  p4: { [ids.A]: 2, [ids.B]: 8, [ids.D]: 10 },
});
async function everyoneVotes(s, ids) {
  for (const [p, alloc] of Object.entries(ALL(ids))) {
    const r = await call(s.store, V, 'POST', `/events/${s.ev}/vote`, s.tok[p], { alloc });
    assert.equal(r.status, 200, p + ' ' + JSON.stringify(r.body));
  }
}

test('Ergebnisphase beginnt, sobald alle bewertet haben; eigenes Ergebnis bleibt Überraschung', async () => {
  const { s, ids } = await votingSetup();
  const vote = (p) => call(s.store, V, 'POST', `/events/${s.ev}/vote`, s.tok[p], { alloc: ALL(ids)[p] });
  await vote('p1'); await vote('p2'); await vote('p3');
  assert.equal((await get(s, V, 'p1')).body.phase, 'voting');
  await vote('p4');
  const p1 = (await get(s, V, 'p1')).body;
  assert.equal(p1.phase, 'results');
  const tot = Object.fromEntries(p1.ideas.map((i) => [i.title, i.total]));
  assert.deepEqual(tot, { A: 7, B: 15, C: 8, D: 14, E: 4, F: 12 });
  const p2 = (await get(s, V, 'p2')).body;           // p2: Ideen A,B,C sind für p2 -> verborgen
  assert.deepEqual(p2.ideas.map((i) => i.title).sort(), ['D', 'E', 'F']);
  // nach Ende keine Änderungen mehr
  assert.equal((await idea(s, V, 'p1', 'p2', 'Neu', '')).status, 409);
  assert.equal((await call(s.store, V, 'POST', `/events/${s.ev}/me`, s.tok.p1, { name: 'X' })).status, 409);
});

test('Ohne Überraschung sehen Beschenkte ihr Ergebnis erst nach Ende', async () => {
  const s = await setup({ surprise: false });
  const ids = {};
  const add = async (k, a, to, t) => { const r = await idea(s, T0, a, to, t, ''); ids[k] = r.body.ideas.find((i) => i.title === t).id; };
  await add('A', 'p1', 'p2', 'A'); await add('B', 'p3', 'p2', 'B');
  assert.equal((await get(s, V, 'p2')).body.ideas.length, 0);                 // vorher nicht
  const after = (await get(s, at(10.5), 'p2')).body;                           // Zieldatum vorbei
  assert.equal(after.phase, 'results');
  assert.equal(after.ideas.length, 2);
});

test('Zieldatum beendet die Runde auch ohne vollständige Abstimmung; Bewertung danach 409', async () => {
  const { s, ids } = await votingSetup();
  const late = at(10.1);
  assert.equal((await get(s, late, 'p1')).body.phase, 'results');
  const r = await call(s.store, late, 'POST', `/events/${s.ev}/vote`, s.tok.p1, { alloc: ALL(ids).p1 });
  assert.equal(r.status, 409);
});

test('Admin: Phasen vorzeitig beenden, Termine ändern, Rechte', async () => {
  const { s, ids } = await votingSetup();
  const admin = (p, now, body) => call(s.store, now, 'POST', `/events/${s.ev}/admin`, s.tok[p], body);
  assert.equal((await admin('p2', T0, { action: 'endIdeas' })).status, 403);
  assert.equal((await get(s, T0, 'p1')).body.phase, 'ideas');
  assert.equal((await admin('p1', T0, { action: 'endIdeas' })).status, 200);
  assert.equal((await get(s, T0, 'p2')).body.phase, 'voting');
  assert.equal((await admin('p1', T0, { action: 'endIdeas' })).status, 409);
  assert.equal((await admin('p1', T0, { action: 'setDates', resultDate: at(1).toISOString() })).status, 200);
  assert.equal((await admin('p1', T0, { action: 'setDates', resultDate: at(-1).toISOString() })).status, 400);
  assert.equal((await get(s, at(1.5), 'p1')).body.phase, 'results'); // neues Zieldatum greift
  const t2 = await setup();
  await admin.call(null, 'p1', T0, { action: 'bogus' }).catch(() => {});
  const x = await call(t2.store, T0, 'POST', `/events/${t2.ev}/admin`, t2.tok.p1, { action: 'setDates', phase1End: at(11).toISOString() });
  assert.equal(x.status, 400);                                        // nach dem Zieldatum
  const y = await call(t2.store, T0, 'POST', `/events/${t2.ev}/admin`, t2.tok.p1, { action: 'setDates', phase1End: at(2).toISOString() });
  assert.equal(y.status, 200);
  assert.equal(y.body.phase1End, at(2).toISOString());
  await call(t2.store, T0, 'POST', `/events/${t2.ev}/admin`, t2.tok.p1, { action: 'endIdeas' });
  const z = await call(t2.store, T0, 'POST', `/events/${t2.ev}/admin`, t2.tok.p1, { action: 'endVoting' });
  assert.equal(z.status, 200);
  assert.equal(z.body.phase, 'results');
});

test('Name ändern und Namen in der Sicht', async () => {
  const s = await setup();
  const r = await call(s.store, T0, 'POST', `/events/${s.ev}/me`, s.tok.p4, { name: '  Oma  ' });
  assert.equal(r.status, 200);
  assert.equal(r.body.me.name, 'Oma');
  assert.equal(r.body.me.named, true);
  assert.equal((await get(s, T0, 'p1')).body.participants.find((p) => p.id === 'p4').name, 'Oma');
  assert.equal((await call(s.store, T0, 'POST', `/events/${s.ev}/me`, s.tok.p4, { name: '' })).status, 400);
});

test('Gleichzeitige Schreibzugriffe gehen nicht verloren (ETag-Wiederholung)', async () => {
  const s = await setup();
  const jobs = [];
  for (let i = 0; i < 12; i++) jobs.push(idea(s, T0, ['p1', 'p3', 'p4'][i % 3], 'p2', 'Idee ' + i, ''));
  const res = await Promise.all(jobs);
  assert.ok(res.every((r) => r.status === 200), JSON.stringify(res.filter((r) => r.status !== 200).map((r) => r.body)));
  const n = (await get(s, T0, 'p1')).body.ideas.length;
  assert.equal(n, 12);
});

test('Unbekannte Pfade und OPTIONS', async () => {
  const s = await setup();
  assert.equal((await call(s.store, T0, 'GET', '/nix')).status, 404);
  assert.equal((await call(s.store, T0, 'OPTIONS', '/events')).status, 204);
  assert.equal(POINTS, 10);
});
