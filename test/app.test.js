const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const app = require('../app');

let server;
let base;

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const customer = { name: 'Test User', email: 'test@example.com', address: '1 Test Street' };
const post = (body) => fetch(`${base}/api/orders`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

test('health check returns 200', async () => {
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, 'healthy');
});

test('all pages load', async () => {
  for (const page of ['/', '/cart', '/checkout', '/orders']) {
    const res = await fetch(base + page);
    assert.equal(res.status, 200, page);
    assert.match(res.headers.get('content-type'), /html/);
  }
});

test('order total uses server prices, not client prices', async () => {
  const res = await post({ customer, items: [{ id: 'mug', quantity: 2, price: 1 }, { id: 'lamp', quantity: 1 }] });
  assert.equal(res.status, 201);
  assert.equal((await res.json()).total, 2 * 1400 + 4500);
});

test('stress endpoint is off by default', async () => {
  assert.equal((await fetch(`${base}/api/stress`)).status, 404);
});

test('invalid orders are rejected', async () => {
  const item = { id: 'mug', quantity: 1 };
  const invalid = [
    '{not json',
    {},
    { customer, items: [] },
    { customer, items: [null] },
    { customer, items: [{ id: 'nope', quantity: 1 }] },
    { customer, items: [{ id: 'mug', quantity: -1 }] },
    { customer, items: [{ id: 'mug', quantity: 1.5 }] },
    { customer, items: [item, item] },
    { customer: { ...customer, email: 'nope' }, items: [item] },
    { customer: { ...customer, name: '  ' }, items: [item] },
  ];
  for (const body of invalid) {
    assert.equal((await post(body)).status, 400, JSON.stringify(body));
  }
});
