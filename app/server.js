const express = require('express');
const { trace, metrics, SpanStatusCode } = require('@opentelemetry/api');
const { logs, SeverityNumber } = require('@opentelemetry/api-logs');

const tracer = trace.getTracer('shop-api');
const meter = metrics.getMeter('shop-api');
const logger = logs.getLogger('shop-api');

// ---------- Custom metrics ----------
const requestDuration = meter.createHistogram('http_request_duration', {
  unit: 's',
  description: 'HTTP request duration per route',
  advice: { explicitBucketBoundaries: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 3, 5, 10] },
});
const stepDuration = meter.createHistogram('checkout_step_duration', {
  unit: 's',
  description: 'Duration of each checkout step',
  advice: { explicitBucketBoundaries: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 3, 5, 10] },
});
const ordersCreated = meter.createCounter('orders_created', {
  description: 'Number of orders created',
});

// ---------- Helpers ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (min, max) => Math.floor(min + Math.random() * (max - min));

const SEVERITY = {
  INFO: SeverityNumber.INFO,
  WARN: SeverityNumber.WARN,
  ERROR: SeverityNumber.ERROR,
};

// Logs are emitted inside the active span, so they carry trace_id / span_id
function log(level, message, attributes = {}) {
  const sc = trace.getActiveSpan()?.spanContext();
  const traceId = sc?.traceId || '';
  logger.emit({
    severityNumber: SEVERITY[level],
    severityText: level,
    body: `${message} trace_id=${traceId}`,
    attributes,
  });
  console.log(JSON.stringify({ level, message, trace_id: traceId, ...attributes }));
}

// Runs fn inside a child span and records its duration as a metric
async function step(name, attrs, fn) {
  return tracer.startActiveSpan(name, async (span) => {
    span.setAttributes(attrs);
    const start = process.hrtime.bigint();
    try {
      return await fn(span);
    } catch (err) {
      span.recordException(err);
      span.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
      throw err;
    } finally {
      const secs = Number(process.hrtime.bigint() - start) / 1e9;
      stepDuration.record(secs, { step: name });
      span.end();
    }
  });
}

// ---------- App ----------
const app = express();
app.use(express.json());

// Add useful request attributes to the auto-created HTTP span + record request metric
app.use((req, res, next) => {
  const userId = req.get('x-user-id') || 'anonymous';
  trace.getActiveSpan()?.setAttributes({
    'app.user.id': userId,
    'app.service': 'shop-api',
  });
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const route = req.route ? req.baseUrl + req.route.path : 'unmatched';
    requestDuration.record(Number(process.hrtime.bigint() - start) / 1e9, {
      'http.method': req.method,
      'http.route': route,
      'http.status_code': res.statusCode,
    });
  });
  next();
});

const PRODUCTS = [
  { id: 1, name: 'Laptop', price: 899 },
  { id: 2, name: 'Headphones', price: 79 },
  { id: 3, name: 'Keyboard', price: 49 },
];

app.get('/health', (req, res) => res.json({ status: 'ok' }));

// Fast endpoint
app.get('/products', async (req, res) => {
  await sleep(rand(10, 40));
  log('INFO', 'Listed products', { 'products.count': PRODUCTS.length });
  res.json(PRODUCTS);
});

async function processOrder(req, res, { slow }) {
  const orderId = `ord-${Date.now()}-${rand(100, 999)}`;
  const items = req.body?.items || [1, 2];
  trace.getActiveSpan()?.setAttributes({ 'order.id': orderId, 'order.type': slow ? 'slow' : 'normal' });
  log('INFO', 'Checkout started', { 'order.id': orderId, 'cart.items': items.length });

  await step('validate-cart', { 'cart.items': items.length }, async () => {
    await sleep(rand(20, 60));
  });

  await step('check-inventory', { 'db.system': 'postgresql', 'db.operation': 'SELECT' }, async () => {
    await sleep(rand(50, 120));
  });

  await step('charge-payment', { 'payment.provider': 'FakePay', 'order.id': orderId }, async (span) => {
    const ms = slow ? rand(2400, 2700) : rand(80, 150);
    if (slow) {
      log('WARN', 'Payment gateway responding slowly', { 'order.id': orderId, 'payment.provider': 'FakePay', 'payment.latency_ms': ms });
    }
    await sleep(ms);
    span.setAttribute('payment.latency_ms', ms);
  });

  await step('save-order', { 'db.system': 'postgresql', 'db.operation': 'INSERT' }, async () => {
    await sleep(rand(30, 80));
  });

  ordersCreated.add(1, { 'order.type': slow ? 'slow' : 'normal' });
  log('INFO', 'Order saved', { 'order.id': orderId });
  res.status(201).json({ orderId, status: 'created' });
}

// Normal checkout (~300ms)
app.post('/checkout', (req, res, next) => processOrder(req, res, { slow: false }).catch(next));

// "Buy Now" - deliberately slow (~3s), payment step is the culprit
app.post('/buy-now', (req, res, next) => processOrder(req, res, { slow: true }).catch(next));

// Failing endpoint
app.get('/error', async (req, res, next) => {
  try {
    await step('load-config', {}, async () => {
      await sleep(rand(10, 30));
      throw new Error('Simulated failure: config service unavailable');
    });
  } catch (err) {
    next(err);
  }
});

app.use((err, req, res, next) => {
  log('ERROR', `Unhandled error: ${err.message}`, { 'http.route': req.path });
  res.status(500).json({ error: err.message });
});

const PORT = process.env.PORT || 8080;
app.listen(PORT, () => console.log(`shop-api listening on http://localhost:${PORT}`));
