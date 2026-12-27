import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createDeliveryHealthRouter, deliveryStatus } from './routes/delivery-health.js';

async function request(query, times = 1) {
  let reads = 0;
  const pool = { query: async (sql) => { if (!sql.includes('raw_events') || sql.includes('ALTER')) return { rows: [] }; reads++; return query(); } };
  const server = express().use('/', createDeliveryHealthRouter({ pool })).listen(0);
  try {
    let res;
    for (let i = 0; i < times; i++) res = await fetch(`http://127.0.0.1:${server.address().port}/`);
    return { status: res.status, body: await res.json(), reads };
  } finally { server.close(); }
}

test('clasifica la entrega', () => {
  assert.equal(deliveryStatus({ delivered: 0, failed: 0 }), 'ok');
  assert.equal(deliveryStatus({ delivered: 5, failed: 1 }), 'degraded');
  assert.equal(deliveryStatus({ delivered: 0, failed: 1 }), 'down');
});

test('responde 503 si ningún mensaje llega a AntonIA y usa caché', async () => {
  const r = await request(async () => ({ rows: [{ delivered: 0, failed: 4, last_delivered_at: null }] }), 3);
  assert.equal(r.status, 503);
  assert.equal(r.body.status, 'down');
  assert.equal(r.reads, 1);
});

test('responde 200 con entregas y no expone errores internos', async () => {
  assert.equal((await request(async () => ({ rows: [{ delivered: 3, failed: 0, last_delivered_at: null }] }))).status, 200);
  const failed = await request(async () => { throw new Error('postgres://secreto'); });
  assert.equal(failed.status, 503);
  assert.deepEqual(failed.body, { status: 'unknown' });
});
