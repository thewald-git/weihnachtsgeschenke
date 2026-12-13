'use strict';
const { handle, CORS } = require('../lib/logic');
let store;
const getStore = () => store || (store = require('../lib/store-cosmos')());

module.exports = async function (context, req) {
  const r = await handle(
    { method: req.method, path: '/' + ((req.params && req.params.rest) || ''), headers: req.headers || {}, query: req.query || {}, body: req.body },
    getStore(),
    new Date()
  );
  context.res = {
    status: r.status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS },
    body: r.body === null ? undefined : JSON.stringify(r.body),
  };
};
