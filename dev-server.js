#!/usr/bin/env node
'use strict';
// Lokaler Entwicklungsserver: statische Dateien + die API, Daten in ./.data (nur zum Ausprobieren).
// Start: node dev-server.js   ->  http://localhost:8080
const http = require('http');
const fs = require('fs');
const path = require('path');
const { handle, CORS } = require('./api/lib/logic');
const store = require('./api/lib/store-file')(path.join(__dirname, '.data'));

const PORT = Number(process.env.PORT) || 8080;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };
const STATIC = new Set(['index.html', 'app.js', 'style.css', 'config.js']);

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 1e6) req.destroy(); });
    req.on('end', async () => {
      let body = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch (e) { /* leer */ }
      const r = await handle({ method: req.method, path: url.pathname.slice(4), headers: req.headers, query: Object.fromEntries(url.searchParams), body }, store, new Date());
      res.writeHead(r.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS });
      res.end(r.body === null ? '' : JSON.stringify(r.body));
    });
    return;
  }
  const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  if (!STATIC.has(name)) { res.writeHead(404); return res.end('Nicht gefunden'); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(name)] || 'text/plain', 'cache-control': 'no-store' });
  fs.createReadStream(path.join(__dirname, name)).pipe(res);
}).listen(PORT, () => console.log('Geschenke-Runde läuft auf http://localhost:' + PORT));
