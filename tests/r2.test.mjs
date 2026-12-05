import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Transient, credentials, fetchBody, retryable, sign, withRetry } from '../scripts/lib/r2.mjs';

test('sign: AWS SigV4 belgesindeki GET Object örneği', () => {
  const h = sign({
    method: 'GET',
    host: 'examplebucket.s3.amazonaws.com',
    path: '/test.txt',
    headers: { range: 'bytes=0-9' },
    payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    date: new Date('2013-05-24T00:00:00Z'),
    region: 'us-east-1',
  });
  assert.equal(
    h.authorization,
    'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
  );
});

test('credentials: eksikse null, bozuk hesap kimliği reddedilir', () => {
  assert.equal(credentials({}), null);
  assert.throws(() => credentials({ R2_ACCOUNT_ID: 'x', R2_ACCESS_KEY_ID: 'a', R2_SECRET_ACCESS_KEY: 'b' }));
});

test('retryable: 429 ve 5xx yeniden denenir, 4xx ve başarı denenmez', () => {
  assert.deepEqual([200, 403, 404, 429, 500, 503].map(retryable), [false, false, false, true, true, true]);
});

const outcomes = (...results) => {
  const calls = [];
  return {
    calls,
    call: async () => {
      const r = results[calls.push(1) - 1];
      if (r instanceof Error) throw r;
      return r;
    },
  };
};

test('withRetry: geçici hata sonrası başarı, bekleme artarak (1, 2 sn)', async () => {
  const waits = [];
  const r = outcomes(new Transient('429'), new Transient('terminated'), 'ok');
  assert.equal(await withRetry(r.call, { wait: async (ms) => waits.push(ms) }), 'ok');
  assert.equal(r.calls.length, 3);
  assert.deepEqual(waits, [1000, 2000]);
});

test('withRetry: deneme hakkı bitince son hata; geçici olmayan hata hemen', async () => {
  const r = outcomes(...Array.from({ length: 4 }, (_, i) => new Transient(`${i}`)), 'ok');
  await assert.rejects(withRetry(r.call, { wait: async () => {} }), { message: '3' });
  assert.equal(r.calls.length, 4);
  const n = outcomes(new Error('404'), 'ok');
  await assert.rejects(withRetry(n.call, { wait: async () => {} }), { message: '404' });
  assert.equal(n.calls.length, 1);
});

const BODY = Buffer.alloc(64 * 1024, 7);
const serve = async (handlers) => {
  let hits = 0;
  const server = createServer((req, res) => (handlers[hits++] ?? handlers.at(-1))(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/x`,
    hits: () => hits,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
};
const whole = (_req, res) => res.writeHead(200, { 'content-length': BODY.length }).end(BODY);
const half = (req, res) => {
  res.writeHead(200, { 'content-length': BODY.length });
  res.write(BODY.subarray(0, 1024));
  return req.socket;
};
const cut = (req, res) => setTimeout(() => half(req, res).destroy(), 20);
const stall = (req, res) => void half(req, res);
const status = (code) => (_req, res) => res.writeHead(code).end('nope');

test('fetchBody: gövdenin tamamı', async () => {
  const s = await serve([whole]);
  try {
    assert.deepEqual(await fetchBody(s.url, {}, 1000), BODY);
  } finally {
    s.close();
  }
});

test('fetchBody: gövde okunurken kopan bağlantı geçici hata', async () => {
  const s = await serve([cut]);
  try {
    await assert.rejects(fetchBody(s.url, {}, 1000), (e) => e instanceof Transient);
  } finally {
    s.close();
  }
});

test('fetchBody: veri gelmeyen gövde süre dolunca kesilir, geçici hata', async () => {
  const s = await serve([stall]);
  const start = performance.now();
  try {
    await assert.rejects(
      fetchBody(s.url, {}, 200),
      (e) => e instanceof Transient && /no data for 0.2 s/.test(e.message),
    );
    assert.ok(performance.now() - start < 2000);
  } finally {
    s.close();
  }
});

test('fetchBody: 503 geçici, 404 değil', async () => {
  const s = await serve([status(503), status(404)]);
  try {
    await assert.rejects(fetchBody(s.url, {}, 1000), (e) => e instanceof Transient && e.message === '503');
    await assert.rejects(fetchBody(s.url, {}, 1000), (e) => !(e instanceof Transient) && /^404 nope/.test(e.message));
  } finally {
    s.close();
  }
});

test('withRetry + fetchBody: kopan ve takılan bağlantıdan sonra dosya iner', async () => {
  const s = await serve([cut, stall, whole]);
  try {
    assert.deepEqual(await withRetry(() => fetchBody(s.url, {}, 200), { wait: async () => {} }), BODY);
    assert.equal(s.hits(), 3);
  } finally {
    s.close();
  }
});
