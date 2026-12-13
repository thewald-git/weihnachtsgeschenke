'use strict';
// Azure Cosmos DB (NoSQL-API). Free Tier reicht locker.
// Container: Partitionsschlüssel /id, TTL aktiviert (Standard-TTL -1), damit "ttl" je Dokument greift.
const { CosmosClient } = require('@azure/cosmos');

module.exports = function cosmosStore() {
  const conn = process.env.COSMOS_CONNECTION_STRING;
  if (!conn) throw new Error('COSMOS_CONNECTION_STRING ist nicht gesetzt.');
  const client = new CosmosClient(conn);
  const c = client.database(process.env.COSMOS_DB || 'geschenke').container(process.env.COSMOS_CONTAINER || 'events');
  const strip = (r) => { const d = { ...r }; for (const k of ['_rid', '_self', '_etag', '_attachments', '_ts']) delete d[k]; return d; };
  return {
    async get(id) {
      try {
        const { resource } = await c.item(id, id).read();
        return resource ? { doc: strip(resource), etag: resource._etag } : { doc: null };
      } catch (e) { if (e.code === 404) return { doc: null }; throw e; }
    },
    async put(doc, etag) {
      try {
        if (etag == null) await c.items.create(doc);
        else await c.item(doc.id, doc.id).replace(doc, { accessCondition: { type: 'IfMatch', condition: etag } });
        return true;
      } catch (e) { if (e.code === 409 || e.code === 412) return false; throw e; }
    },
  };
};
