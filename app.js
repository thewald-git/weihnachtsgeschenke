(function () {
'use strict';

var API = ((window.GW_CONFIG && window.GW_CONFIG.API_BASE) || '').replace(/\/+$/, '') + '/api';
var app = document.getElementById('app');
var R = null;          // Route { eid, tok }
var V = null;          // letzte Sicht vom Server
var lastJson = '';
var S = { err: '', busy: false, fatal: '', drafts: {}, alloc: {}, confirm: '', editName: false, nameDraft: '', form: null, adminDates: null, welcome: false, offset: 0 };
var pollTimer = null;

/* ---------- Helfer ---------- */
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function now() { return Date.now() + S.offset; }
function fmt(iso) { return new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }); }
function remain(iso) {
  var ms = Date.parse(iso) - now();
  if (ms <= 0) return 'jetzt';
  var m = Math.floor(ms / 60000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mi = m % 60;
  if (d > 0) return 'noch ' + d + (d === 1 ? ' Tag ' : ' Tage ') + h + ' Std';
  if (h > 0) return 'noch ' + h + ' Std ' + mi + ' Min';
  return 'noch ' + mi + ' Min';
}
function pad(n) { return (n < 10 ? '0' : '') + n; }
function dateInput(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function endOfDay(v) { var p = v.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 23, 59, 0).toISOString(); }
function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* egal */ } }
function baseUrl() { return location.href.split('#')[0]; }
function linkFor(eid, tok) { return baseUrl() + '#/r/' + eid + '/' + tok; }
function name(id) { var p = V.participants.filter(function (x) { return x.id === id; })[0]; return p ? p.name : '?'; }
function copy(btn, text) {
  var ok = function () { var o = btn.textContent; btn.textContent = 'Kopiert ✓'; setTimeout(function () { btn.textContent = o; }, 1500); };
  try { navigator.clipboard.writeText(text).then(ok, function () { btn.textContent = 'Bitte Text markieren'; }); } catch (e) { btn.textContent = 'Bitte Text markieren'; }
}
function parseRoute() {
  var m = /^#\/r\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)$/.exec(location.hash);
  return m ? { eid: m[1], tok: m[2] } : null;
}

/* ---------- API ---------- */
async function api(method, path, body, tok) {
  var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 15000);
  try {
    var r = await fetch(API + path, { method: method, signal: ctl.signal, headers: { 'content-type': 'application/json', 'x-token': tok || '' }, body: body ? JSON.stringify(body) : undefined });
    var j = null; try { j = await r.json(); } catch (e) { /* leer */ }
    if (!r.ok) { var err = new Error((j && j.error) || 'Fehler ' + r.status); err.status = r.status; throw err; }
    return j;
  } catch (e) {
    if (e.name === 'AbortError') { var e2 = new Error('Keine Antwort vom Server.'); e2.status = 0; throw e2; }
    if (e instanceof TypeError) { var e3 = new Error('Server nicht erreichbar.'); e3.status = 0; throw e3; }
    throw e;
  } finally { clearTimeout(t); }
}
function setView(v) {
  V = v; S.offset = Date.parse(v.now) - Date.now();
  if (!S.allocLoaded || S.allocLoaded !== v.id + v.me.id) {
    S.allocLoaded = v.id + v.me.id;
    try { S.alloc = JSON.parse(lsGet('gw-alloc-' + v.id + '-' + v.me.id) || '{}'); } catch (e) { S.alloc = {}; }
  }
}
async function load(silent) {
  if (!R) return;
  try {
    var v = await api('GET', '/events/' + R.eid, null, R.tok);
    var j = JSON.stringify(v);
    S.fatal = '';
    if (j !== lastJson) { lastJson = j; setView(v); render(); } else { S.offset = Date.parse(v.now) - Date.now(); }
  } catch (e) {
    if (e.status === 401 || e.status === 404) { S.fatal = e.status === 404 ? 'Diese Runde gibt es nicht (mehr).' : 'Dieser Link ist ungültig.'; V = null; render(); }
    else if (!silent) { S.err = e.message; render(); }
    else if (V) { S.err = 'Verbindung unterbrochen, ich versuche es weiter …'; render(); }
  }
}
function schedule() {
  clearTimeout(pollTimer);
  var ms = !V ? 5000 : V.phase === 'voting' ? 4000 : V.phase === 'ideas' ? 8000 : 30000;
  pollTimer = setTimeout(async function () { if (!document.hidden) await load(true); schedule(); }, ms);
}
async function act(fn) {
  if (S.busy) return;
  S.busy = true; S.err = ''; render();
  try { var v = await fn(); lastJson = JSON.stringify(v); setView(v); }
  catch (e) { S.err = e.message; if (e.status === 409) { S.busy = false; await load(); } }
  S.busy = false; render();
}

/* ---------- Startseite ---------- */
function defaults() {
  var t = new Date();
  return { occasion: '', adminName: '', count: 6, budget: '', phase1End: dateInput(new Date(t.getFullYear(), t.getMonth(), t.getDate() + 7)), resultDate: dateInput(new Date(t.getFullYear(), t.getMonth(), t.getDate() + 14)), surprise: true, names: '' };
}
function viewLanding() {
  if (!S.form) S.form = defaults();
  var f = S.form, last = lsGet('gw-last'), h = '';
  h += '<div class="hero"><h2 style="margin:6px 0">Wer bekommt was? Entscheidet gemeinsam.</h2><p>Jeder Teilnehmer schlägt Geschenke für die anderen vor. Danach bewerten alle die Ideen mit einem Punktesystem. Am Ende steht für jede Person das Geschenk, das die Gruppe am besten findet. Kostenlos, ohne Registrierung, ohne Login.</p></div>';
  h += '<div class="steps"><div><b>1 · Ideen sammeln</b>Jeder trägt Ideen für die anderen ein und sieht, was für die anderen schon vorgeschlagen wurde. Nur für sich selbst sieht man nichts.</div><div><b>2 · Bewerten</b>Pro beschenkter Person verteilt jeder 10 Punkte auf die Ideen. Nur einmal, endgültig. Die Summen sind live sichtbar, wer wie bewertet hat nicht.</div><div><b>3 · Ergebnis</b>Wenn alle bewertet haben oder die Zeit abgelaufen ist, gibt es nur noch das Ergebnis.</div></div>';
  if (last) h += '<div class="note">Du hast hier zuletzt eine Runde geöffnet: <a href="' + esc(last) + '">weiter zur Runde</a></div>';
  h += '<div class="card"><h2>Neue Runde starten</h2>';
  if (S.err) h += '<div class="err">' + esc(S.err) + '</div>';
  h += '<label>Anlass</label><input type="text" maxlength="80" data-form="occasion" data-key="f-occ" value="' + esc(f.occasion) + '" placeholder="z. B. Weihnachten 2026 bei Familie Ewald">';
  h += '<div class="grid2"><div><label>Dein Name</label><input type="text" maxlength="40" data-form="adminName" data-key="f-adm" value="' + esc(f.adminName) + '"></div>';
  h += '<div><label>Anzahl Teilnehmer (inkl. dir, 3 bis 12)</label><input type="number" min="3" max="12" data-form="count" data-key="f-cnt" value="' + esc(f.count) + '"></div></div>';
  h += '<label>Budget pro Geschenk</label><input type="text" maxlength="40" data-form="budget" data-key="f-bud" value="' + esc(f.budget) + '" placeholder="z. B. bis 50 €">';
  h += '<div class="grid2"><div><label>Ideenphase endet am</label><input type="date" data-form="phase1End" data-key="f-p1" value="' + esc(f.phase1End) + '"></div>';
  h += '<div><label>Ergebnis spätestens am</label><input type="date" data-form="resultDate" data-key="f-res" value="' + esc(f.resultDate) + '"></div></div>';
  h += '<div class="muted" style="margin-top:6px">Die Bewertung läuft vom Ende der Ideenphase bis zum Zieldatum, oder bis alle bewertet haben. Du kannst beides später ändern oder die Phasen vorzeitig beenden.</div>';
  h += '<label>Namen der anderen (optional, einer pro Zeile)</label><textarea data-form="names" data-key="f-nam" placeholder="Sonst tragen sich die Teilnehmer beim ersten Öffnen selbst ein.">' + esc(f.names) + '</textarea>';
  h += '<label class="check"><input type="checkbox" data-form="surprise" ' + (f.surprise ? 'checked' : '') + '><span>Überraschung: Beschenkte sehen ihr eigenes Ergebnis nie. Ohne Haken sehen sie es, sobald die Runde abgeschlossen ist.</span></label>';
  h += '<button class="primary" data-act="create" ' + (S.busy ? 'disabled' : '') + '>' + (S.busy ? 'Lege an …' : 'Runde starten und Links erzeugen') + '</button></div>';
  return h;
}
async function createEvent() {
  var f = S.form; S.err = '';
  if (!f.phase1End || !f.resultDate) { S.err = 'Bitte beide Termine wählen.'; render(); return; }
  S.busy = true; render();
  try {
    var v = await api('POST', '/events', {
      occasion: f.occasion, adminName: f.adminName, count: Number(f.count), budget: f.budget, surprise: f.surprise,
      phase1End: endOfDay(f.phase1End), resultDate: endOfDay(f.resultDate),
      names: f.names.split('\n').map(function (x) { return x.trim(); }).filter(Boolean),
    });
    var tok = v.admin.participants[0].token, hash = '#/r/' + v.eventId + '/' + tok;
    lsSet('gw-last', baseUrl() + hash);
    S.welcome = true; S.form = null; lastJson = ''; V = null; S.busy = false;
    location.hash = hash; // löst hashchange aus
  } catch (e) { S.err = e.message; S.busy = false; render(); }
}

/* ---------- Teilnehmerseite ---------- */
function others() { return V.participants.filter(function (p) { return p.id !== V.me.id; }); }
function ideasTo(id) { return V.ideas.filter(function (i) { return i.to === id; }); }

function viewHead() {
  var h = '<div class="card"><h2>' + esc(V.occasion) + '</h2><div class="muted">' + (V.budget ? 'Budget pro Geschenk: <b>' + esc(V.budget) + '</b> · ' : '') + V.participants.length + ' Teilnehmer</div>';
  var ph = V.phase, st = function (k, label, idx) { var order = { ideas: 0, voting: 1, results: 2 }; return '<span class="' + (order[ph] === idx ? 'on' : order[ph] > idx ? 'done' : '') + '">' + label + '</span>'; };
  h += '<div class="stepper">' + st('ideas', '1 Ideen', 0) + st('voting', '2 Bewerten', 1) + st('results', '3 Ergebnis', 2) + '</div>';
  if (ph === 'ideas') h += '<div class="muted">Ideenphase bis <b>' + fmt(V.phase1End) + '</b> (' + remain(V.phase1End) + '). Danach Bewertung, spätestens bis ' + fmt(V.resultDate) + '.</div>';
  else if (ph === 'voting') h += '<div class="muted">Bewertung bis spätestens <b>' + fmt(V.resultDate) + '</b> (' + remain(V.resultDate) + '), oder sobald alle bewertet haben. Bisher haben ' + V.voterCount + ' von ' + V.participants.length + ' bewertet.</div>';
  else h += '<div class="muted">Die Runde ist abgeschlossen. Es gibt nur noch das Ergebnis.</div>';
  h += '</div>';
  return h;
}
function viewName() {
  var m = V.me;
  if (V.phase === 'results') return '';
  if (!m.named || S.editName) {
    return '<div class="card"><h2>' + (m.named ? 'Name ändern' : 'Wie heißt du?') + '</h2><p class="muted">Diesen Namen sehen die anderen bei deinen Ideen und in der Liste.</p><div class="row"><input type="text" style="flex:1" maxlength="40" data-key="nm" data-name value="' + esc(S.nameDraft || m.name) + '"><button class="primary" data-act="save-name">Speichern</button>' + (m.named ? '<button data-act="cancel-name">Abbrechen</button>' : '') + '</div></div>';
  }
  return '<div class="muted" style="text-align:center">Du bist <b>' + esc(m.name) + '</b> · <a href="#" data-act="edit-name">Name ändern</a></div>';
}
function ideaCard(i, opts) {
  var h = '<div class="idea' + (opts.win ? ' win' : '') + '">' + (opts.win ? '<div class="crown">★ FAVORIT</div>' : '') + '<div class="t">' + esc(i.title) + '</div>' + (i.desc ? '<div class="d">' + esc(i.desc) + '</div>' : '') + '<div class="by">von ' + esc(name(i.a)) + (i.mine ? ' (deine Idee)' : '') + '</div>';
  h += opts.extra || '';
  return h + '</div>';
}
function viewIdeas() {
  var h = '<div class="card"><p class="muted" style="margin:0">Schlage für jede Person ein oder mehrere Geschenke vor (bis zu 5 pro Person). Du siehst, was andere für die anderen vorgeschlagen haben. Für dich selbst bleibt alles geheim.</p></div>';
  others().forEach(function (p) {
    var list = ideasTo(p.id), d = S.drafts[p.id] || { title: '', desc: '' };
    h += '<div class="card"><h2>Für ' + esc(p.name) + ' 🎁</h2><div class="muted">' + list.length + ' Idee' + (list.length === 1 ? '' : 'n') + ' bisher</div>';
    list.forEach(function (i) { h += ideaCard(i, { extra: i.mine ? '<div style="margin-top:6px"><button class="small danger" data-act="del" data-id="' + esc(i.id) + '">Löschen</button></div>' : '' }); });
    h += '<label>Deine Idee für ' + esc(p.name) + '</label><input type="text" maxlength="120" data-key="ti-' + p.id + '" data-draft="' + p.id + '" data-f="title" value="' + esc(d.title) + '" placeholder="z. B. Bluetooth-Lautsprecher fürs Bad">';
    h += '<label>Warum passt das? (optional)</label><textarea maxlength="600" data-key="de-' + p.id + '" data-draft="' + p.id + '" data-f="desc">' + esc(d.desc) + '</textarea>';
    h += '<div style="margin-top:10px"><button class="primary" data-act="add" data-id="' + p.id + '" ' + (S.busy ? 'disabled' : '') + '>Idee hinzufügen</button></div></div>';
  });
  return h;
}
function groupSum(t) { return ideasTo(t).filter(function (i) { return !i.mine; }).reduce(function (s, i) { return s + (S.alloc[i.id] || 0); }, 0); }
function allValid() {
  return others().every(function (p) { var r = ideasTo(p.id).filter(function (i) { return !i.mine; }); return !r.length || groupSum(p.id) === V.points; });
}
function viewVoting() {
  var voted = V.me.voted, P = V.points, h = '';
  // Hat eine Person nur eine bewertbare Idee, bekommt sie automatisch alle Punkte.
  if (!voted) others().forEach(function (p) { var r = ideasTo(p.id).filter(function (i) { return !i.mine; }); if (r.length === 1 && !S.alloc[r[0].id]) S.alloc[r[0].id] = P; });
  h += '<div class="card"><p class="muted" style="margin:0">' + (voted ? 'Du hast bewertet, danke! Unten siehst du live, wie die Gruppe insgesamt bewertet.' : 'Verteile pro Person genau ' + P + ' Punkte auf die Ideen. Eigene Ideen kannst du nicht bewerten. Du kannst nur einmal abschicken. Die Summen aller sind live sichtbar, wer wie bewertet hat nicht.') + '</p></div>';
  others().forEach(function (p) {
    var list = ideasTo(p.id), max = Math.max(1, Math.max.apply(null, list.map(function (i) { return i.total || 0; }).concat([0])));
    var sum = groupSum(p.id), rateable = list.filter(function (i) { return !i.mine; }).length;
    h += '<div class="card"><h2>Ideen für ' + esc(p.name) + '</h2>';
    if (!voted && rateable) h += '<div class="muted"><b>' + sum + ' von ' + P + '</b> Punkten verteilt' + (sum === P ? ' ✓' : '') + '</div>';
    if (!list.length) h += '<div class="muted">Es gibt keine Ideen für diese Person.</div>';
    list.forEach(function (i) {
      var extra = '<div class="bar"><i style="width:' + Math.round(100 * (i.total || 0) / max) + '%"></i></div><div class="tot">Gruppe gesamt: <b>' + (i.total || 0) + '</b> Punkte' + (voted && !i.mine ? ' · Deine Punkte: <b>' + (i.my || 0) + '</b>' : '') + '</div>';
      if (!voted && !i.mine) {
        var n = S.alloc[i.id] || 0;
        extra += '<div class="pts"><button data-act="pt" data-id="' + esc(i.id) + '" data-d="-1" aria-label="Einen Punkt weniger" ' + (n <= 0 ? 'disabled' : '') + '>−</button><span class="n">' + n + '</span><button data-act="pt" data-id="' + esc(i.id) + '" data-d="1" data-to="' + p.id + '" aria-label="Einen Punkt mehr" ' + (sum >= P ? 'disabled' : '') + '>+</button></div>';
      }
      h += ideaCard(i, { extra: extra });
    });
    h += '</div>';
  });
  if (!voted) {
    var ok = allValid();
    h += '<div class="card"><h2>Bewertung abschicken</h2><p class="muted">' + (ok ? 'Alles verteilt. Nach dem Abschicken kannst du nichts mehr ändern.' : 'Verteile für jede Person genau ' + P + ' Punkte, dann kannst du abschicken.') + '</p><button class="primary" data-act="vote" ' + (!ok || S.busy ? 'disabled' : '') + '>' + (S.confirm === 'vote' ? 'Sicher? Nochmal klicken zum Abschicken' : 'Bewertung endgültig abschicken') + '</button></div>';
  }
  return h;
}
function viewResults() {
  var h = '<div class="card"><h2>Ergebnis 🏆</h2><p class="muted" style="margin:0">Pro Person die Idee mit den meisten Punkten.' + (V.surprise ? ' Dein eigenes Ergebnis bleibt eine Überraschung.' : '') + '</p></div>';
  var shown = V.participants.filter(function (p) { return p.id !== V.me.id || !V.surprise; });
  shown.forEach(function (p) {
    var list = ideasTo(p.id).slice().sort(function (a, b) { return (b.total || 0) - (a.total || 0); });
    var max = list.length ? (list[0].total || 0) : 0;
    h += '<div class="card"><h2>' + (p.id === V.me.id ? 'Für dich' : 'Für ' + esc(p.name)) + '</h2>';
    if (!list.length) h += '<div class="muted">Keine Ideen.</div>';
    list.forEach(function (i) { h += ideaCard(i, { win: max > 0 && i.total === max, extra: '<div class="bar"><i style="width:' + (max ? Math.round(100 * (i.total || 0) / max) : 0) + '%"></i></div><div class="tot"><b>' + (i.total || 0) + '</b> Punkte</div>' }); });
    h += '</div>';
  });
  if (V.surprise) h += '<div class="card"><h2>Für dich</h2><div class="muted">Überraschung! 🎁</div></div>';
  return h;
}

/* ---------- Organisator ---------- */
function viewAdmin() {
  var a = V.admin, h = '<div class="card"><h2>Organisator 🛠</h2>';
  if (S.welcome) h += '<div class="okb"><b>Die Runde ist angelegt.</b> Schicke jetzt jedem Teilnehmer seinen persönlichen Link. Deinen eigenen Link (diese Seite) speicherst du am besten als Lesezeichen.</div>';
  h += '<p class="muted">Jeder Teilnehmer braucht seinen eigenen Link. Der Link ist der Zugang, bitte nicht weitergeben.</p>';
  h += '<table class="tbl"><tr><th>Name</th><th>Ideen</th><th>Bewertet</th><th>Link</th></tr>';
  var lines = [];
  a.participants.forEach(function (p) {
    var l = linkFor(V.id, p.token);
    lines.push(p.name + ': ' + l);
    h += '<tr><td>' + esc(p.name) + (p.id === V.me.id ? ' (du)' : '') + (p.named ? '' : ' <span class="muted">(noch nicht eingetragen)</span>') + '</td><td>' + p.ideaCount + '</td><td>' + (p.voted ? '✅' : V.phase === 'ideas' ? '–' : '⬜') + '</td><td><button class="small" data-act="copy" data-v="' + esc(l) + '">Link kopieren</button></td></tr>';
  });
  h += '</table>';
  var msg = 'Hallo! Wir sammeln Geschenkideen: ' + V.occasion + (V.budget ? ' (Budget ' + V.budget + ')' : '') + '. Ideenphase bis ' + fmt(V.phase1End) + '. Dein persönlicher Link (bitte nicht weitergeben):';
  h += '<div class="row" style="margin-top:10px"><button data-act="copy" data-v="' + esc(a.participants.map(function (p) { return p.name + ':\n' + msg + '\n' + linkFor(V.id, p.token); }).join('\n\n')) + '">Alle Links mit Nachrichtentext kopieren</button></div>';
  h += '<h3>Termine und Ablauf</h3>';
  var d = S.adminDates || (S.adminDates = { p1: dateInput(new Date(V.phase1End)), res: dateInput(new Date(V.resultDate)) });
  if (V.phase !== 'results') {
    h += '<div class="grid2">' + (V.phase === 'ideas' ? '<div><label>Ideenphase endet am</label><input type="date" data-key="ad-p1" data-adm="p1" value="' + esc(d.p1) + '"></div>' : '') + '<div><label>Ergebnis spätestens am</label><input type="date" data-key="ad-res" data-adm="res" value="' + esc(d.res) + '"></div></div>';
    h += '<div class="row" style="margin-top:10px"><button data-act="dates">Termine speichern</button>';
    if (V.phase === 'ideas') h += '<button class="danger" data-act="end-ideas">' + (S.confirm === 'end-ideas' ? 'Sicher? Nochmal klicken' : 'Ideenphase jetzt beenden') + '</button>';
    if (V.phase === 'voting') h += '<button class="danger" data-act="end-voting">' + (S.confirm === 'end-voting' ? 'Sicher? Nochmal klicken' : 'Bewertung jetzt beenden') + '</button>';
    h += '</div>';
  } else h += '<div class="muted">Die Runde ist abgeschlossen.</div>';
  return h + '</div>';
}

/* ---------- Rendern ---------- */
function render() {
  var ae = document.activeElement, key = ae && ae.dataset ? ae.dataset.key : null, ss = null, se = null, sy = window.scrollY;
  try { if (key && ae.selectionStart != null) { ss = ae.selectionStart; se = ae.selectionEnd; } } catch (e) { /* kein Textfeld */ }
  var h = '';
  if (!R) h = viewLanding();
  else if (S.fatal) h = '<div class="card"><h2>Hoppla</h2><p class="muted">' + esc(S.fatal) + ' Bitte nutze den Link, den du vom Organisator bekommen hast.</p><a href="' + esc(baseUrl()) + '">Zur Startseite</a></div>';
  else if (!V) h = '<div class="card muted">Lade …</div>';
  else {
    h += S.err ? '<div class="err">' + esc(S.err) + '</div>' : '';
    h += viewHead() + viewName();
    h += V.phase === 'results' ? viewResults() : V.phase === 'voting' ? viewVoting() : viewIdeas();
    if (V.me.isAdmin) h += viewAdmin();
  }
  app.innerHTML = h;
  if (key) { var el = app.querySelector('[data-key="' + key + '"]'); if (el) { el.focus(); try { if (ss != null) el.setSelectionRange(ss, se); } catch (e) { /* ok */ } } }
  window.scrollTo(0, sy);
}

/* ---------- Ereignisse ---------- */
app.addEventListener('input', function (e) {
  var t = e.target, d = t.dataset || {};
  if (d.form) { S.form[d.form] = t.type === 'checkbox' ? t.checked : t.value; }
  else if (d.draft) { S.drafts[d.draft] = S.drafts[d.draft] || { title: '', desc: '' }; S.drafts[d.draft][d.f] = t.value; }
  else if (d.adm) { S.adminDates[d.adm] = t.value; }
  else if (d.name !== undefined) { S.nameDraft = t.value; }
});
app.addEventListener('change', function (e) { var t = e.target; if (t.dataset && t.dataset.form && t.type === 'checkbox') S.form[t.dataset.form] = t.checked; });
app.addEventListener('keydown', function (e) {
  var t = e.target, d = t.dataset || {};
  if (e.key === 'Enter' && d.draft && d.f === 'title') { e.preventDefault(); addIdea(d.draft); }
  if (e.key === 'Enter' && d.name !== undefined) { e.preventDefault(); saveName(); }
});
function addIdea(to) {
  var d = S.drafts[to] || {}; if (!(d.title || '').trim()) return;
  act(async function () { var v = await api('POST', '/events/' + R.eid + '/ideas', { to: to, title: d.title, desc: d.desc }, R.tok); S.drafts[to] = { title: '', desc: '' }; return v; });
}
function saveName() { var n = (S.nameDraft || V.me.name).trim(); if (!n) return; act(async function () { var v = await api('POST', '/events/' + R.eid + '/me', { name: n }, R.tok); S.editName = false; S.nameDraft = ''; return v; }); }
function twoStep(key, fn) { if (S.confirm !== key) { S.confirm = key; render(); setTimeout(function () { if (S.confirm === key) { S.confirm = ''; render(); } }, 4000); return; } S.confirm = ''; fn(); }
app.addEventListener('click', function (e) {
  var b = e.target.closest('[data-act]'); if (!b) return;
  var a = b.dataset.act, id = b.dataset.id;
  if (a === 'edit-name') { e.preventDefault(); S.editName = true; S.nameDraft = V.me.name; render(); }
  else if (a === 'cancel-name') { S.editName = false; render(); }
  else if (a === 'save-name') saveName();
  else if (a === 'create') createEvent();
  else if (a === 'add') addIdea(id);
  else if (a === 'del') act(function () { return api('DELETE', '/events/' + R.eid + '/ideas/' + id, null, R.tok); });
  else if (a === 'pt') {
    var d = Number(b.dataset.d), cur = S.alloc[id] || 0, idea = V.ideas.filter(function (i) { return i.id === id; })[0];
    if (d > 0 && groupSum(idea.to) >= V.points) return;
    S.alloc[id] = Math.max(0, cur + d); lsSet('gw-alloc-' + V.id + '-' + V.me.id, JSON.stringify(S.alloc)); S.confirm = ''; render();
  }
  else if (a === 'vote') twoStep('vote', function () {
    var alloc = {}; Object.keys(S.alloc).forEach(function (k) { if (S.alloc[k] > 0 && V.ideas.some(function (i) { return i.id === k && !i.mine; })) alloc[k] = S.alloc[k]; });
    act(async function () { var v = await api('POST', '/events/' + R.eid + '/vote', { alloc: alloc }, R.tok); lsSet('gw-alloc-' + V.id + '-' + V.me.id, '{}'); return v; });
  });
  else if (a === 'copy') copy(b, b.dataset.v);
  else if (a === 'dates') act(function () { return api('POST', '/events/' + R.eid + '/admin', { action: 'setDates', phase1End: V.phase === 'ideas' ? endOfDay(S.adminDates.p1) : undefined, resultDate: endOfDay(S.adminDates.res) }, R.tok).then(function (v) { S.adminDates = null; return v; }); });
  else if (a === 'end-ideas') twoStep('end-ideas', function () { act(function () { return api('POST', '/events/' + R.eid + '/admin', { action: 'endIdeas' }, R.tok); }); });
  else if (a === 'end-voting') twoStep('end-voting', function () { act(function () { return api('POST', '/events/' + R.eid + '/admin', { action: 'endVoting' }, R.tok); }); });
});

function route() {
  var r = parseRoute();
  var same = r && R && r.eid === R.eid && r.tok === R.tok;
  if (same) return;
  R = r; V = null; lastJson = ''; S.fatal = ''; S.err = ''; S.adminDates = null; S.confirm = '';
  if (R) { lsSet('gw-last', baseUrl() + location.hash); render(); load(false).then(schedule); }
  else { clearTimeout(pollTimer); render(); }
}
window.addEventListener('hashchange', route);
document.addEventListener('visibilitychange', function () { if (!document.hidden && R) load(true); });
setInterval(function () { if (V && !(document.activeElement && /INPUT|TEXTAREA/.test(document.activeElement.tagName))) render(); }, 30000);
route();
})();
