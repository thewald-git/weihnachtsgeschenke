'use strict';
// In-Memory-Speicher mit ETag-Prüfung. Für Tests und lokale Entwicklung.
module.exports = function memoryStore() {
  const m = new Map();
  let n = 0;
  return {
    async get(id) {
      const e = m.get(id);
      return e ? { doc: JSON.parse(e.json), etag: e.etag } : { doc: null };
    },
    async put(doc, etag) {
      const cur = m.get(doc.id);
      if (etag == null ? !!cur : !cur || cur.etag !== etag) return false;
      m.set(doc.id, { json: JSON.stringify(doc), etag: String(++n) });
      return true;
    },
    _dump: () => m,
  };
};
