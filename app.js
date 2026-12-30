const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const products = require('./products');

const MAX_QUANTITY = 20;
const FIELD_LIMITS = { name: 100, email: 200, address: 300 };

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '20kb' }));

// Load balancer health probe. Returns 200 whenever this instance can serve requests.
app.get('/health', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ status: 'healthy', instance: os.hostname(), uptime: Math.round(process.uptime()) });
});

app.get('/api/products', (req, res) => {
  res.json(products);
});

// The browser sends only ids and quantities. Prices always come from the server.
app.post('/api/orders', (req, res) => {
  const { items, customer } = req.body ?? {};

  const details = {};
  for (const [field, limit] of Object.entries(FIELD_LIMITS)) {
    const value = customer?.[field];
    if (typeof value !== 'string' || !value.trim() || value.length > limit) {
      return res.status(400).json({ error: `Enter a valid ${field}.` });
    }
    details[field] = value.trim();
  }
  if (!/^\S+@\S+\.\S+$/.test(details.email)) {
    return res.status(400).json({ error: 'Enter a valid email.' });
  }

  if (!Array.isArray(items) || items.length === 0 || items.length > products.length) {
    return res.status(400).json({ error: 'Your cart is empty or invalid.' });
  }
  const lines = [];
  for (const item of items) {
    const product = products.find((p) => p.id === item?.id);
    const quantity = item?.quantity;
    const repeated = lines.some((line) => line.id === item?.id);
    if (!product || repeated || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      return res.status(400).json({ error: 'Your cart contains an invalid item.' });
    }
    lines.push({ id: product.id, name: product.name, price: product.price, quantity });
  }

  res.status(201).json({
    id: crypto.randomBytes(5).toString('hex').toUpperCase(),
    createdAt: new Date().toISOString(),
    customer: details,
    items: lines,
    total: lines.reduce((sum, line) => sum + line.price * line.quantity, 0),
  });
});

// CPU-heavy request for autoscale load tests. Off unless ENABLE_STRESS=true, because
// anyone who can reach it can slow the site down.
if (process.env.ENABLE_STRESS === 'true') {
  app.get('/api/stress', (req, res, next) => {
    crypto.pbkdf2('stress', 'salt', 20_000, 64, 'sha512', (err) => {
      if (err) return next(err);
      res.set('Cache-Control', 'no-store');
      res.json({ status: 'done', instance: os.hostname() });
    });
  });
}

// Serves /, /cart, /checkout and /orders from the matching .html files.
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status ?? 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Something went wrong.' : 'Invalid request.' });
});

module.exports = app;
