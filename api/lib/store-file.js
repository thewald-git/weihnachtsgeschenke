'use strict';
// Dateispeicher für die lokale Entwicklung (eine JSON-Datei je Runde). Nicht für Produktion.
const fs = require('fs');
const path = require('path');
module.exports = function fileStore(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = (id) => path.join(dir, id.replace(/[^A-Za-z0-9_-]/g, '_') + '.json');
  let chain = Promise.resolve();
  const lock = (fn) => (chain = chain.then(fn, fn));
  return {
    get: (id) => lock(async () => {
      try { const raw = fs.readFileSync(file(id), 'utf8'); return { doc: JSON.parse(raw), etag: String(raw.length) + ':' + fs.statSync(file(id)).mtimeMs }; }
      catch (e) { return { doc: null }; }
    }),
    put: (doc, etag) => lock(async () => {
      let cur = null;
      try { const raw = fs.readFileSync(file(doc.id), 'utf8'); cur = String(raw.length) + ':' + fs.statSync(file(doc.id)).mtimeMs; } catch (e) { /* neu */ }
      if (etag == null ? cur !== null : cur !== etag) return false;
      fs.writeFileSync(file(doc.id), JSON.stringify(doc));
      return true;
    }),
  };
};
