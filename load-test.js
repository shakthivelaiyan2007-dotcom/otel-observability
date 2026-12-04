// Generates normal, slow and failing requests. Run: node load-test.js
const BASE = process.env.API_URL || 'http://localhost:8080';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, path, label) {
  const start = Date.now();
  try {
    const res = await fetch(BASE + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-user-id': `user-${Math.ceil(Math.random() * 5)}` },
      body: method === 'POST' ? JSON.stringify({ items: [1, 2] }) : undefined,
    });
    console.log(`${label.padEnd(8)} ${method} ${path} -> ${res.status} in ${Date.now() - start}ms`);
  } catch (e) {
    console.log(`${label} failed: ${e.message} (is the API running?)`);
  }
}

(async () => {
  console.log('Phase 1: normal traffic');
  for (let i = 0; i < 30; i++) {
    await call('GET', '/products', 'NORMAL');
    await call('POST', '/checkout', 'NORMAL');
    await sleep(300);
  }
  console.log('Phase 2: slow "Buy Now" requests');
  for (let i = 0; i < 6; i++) {
    await call('POST', '/buy-now', 'SLOW');
    await call('GET', '/products', 'NORMAL');
    await sleep(500);
  }
  console.log('Phase 3: errors');
  for (let i = 0; i < 4; i++) {
    await call('GET', '/error', 'ERROR');
    await sleep(300);
  }
  console.log('Done. Open Grafana at http://localhost:3000');
})();
