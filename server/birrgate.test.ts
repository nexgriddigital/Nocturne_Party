import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBirrGateCandidateEndpoints,
  buildBirrGateEndpoints,
  DEPOSIT_AMOUNT_ETB,
  initiateBirrGatePayment,
  isPrivateOrLoopbackHost,
  normalizeBirrGateChannel,
  sanitizeExternalHttpUrl,
  verifyBirrGatePaymentWithGateway,
  verifyBirrGateWebhookSignature,
} from './birrgate.ts';

test('DEPOSIT_AMOUNT_ETB is fixed at 50 ETB', () => {
  assert.equal(DEPOSIT_AMOUNT_ETB, 50);
});

test('sanitizeExternalHttpUrl allows http/https, rewrites loopback with gateway origin, and rejects javascript/data schemes', () => {
  assert.equal(
    sanitizeExternalHttpUrl('https://pay.birrgate.et/checkout/123'),
    'https://pay.birrgate.et/checkout/123'
  );
  assert.equal(
    sanitizeExternalHttpUrl('/checkout/BG-1', 'https://pay.birrgate.et'),
    'https://pay.birrgate.et/checkout/BG-1'
  );
  assert.equal(
    sanitizeExternalHttpUrl('https://localhost:10000/pay/bg_tx_1?session=abc', 'https://pay.birrgate.et'),
    'https://pay.birrgate.et/pay/bg_tx_1?session=abc'
  );
  assert.equal(sanitizeExternalHttpUrl('//evil.example/x', 'https://pay.birrgate.et'), null);
  assert.equal(sanitizeExternalHttpUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeExternalHttpUrl('data:text/html,<h1>x</h1>'), null);
  assert.equal(sanitizeExternalHttpUrl('not a url'), null);
});

test('buildBirrGateEndpoints blocks private/loopback SSRF hosts and resolves public endpoints cleanly', () => {
  assert.equal(isPrivateOrLoopbackHost('127.0.0.1'), true);
  assert.equal(isPrivateOrLoopbackHost('169.254.169.254'), true);
  assert.equal(isPrivateOrLoopbackHost('10.0.0.5'), true);
  assert.equal(buildBirrGateEndpoints('http://127.0.0.1:8080', 'BG-1'), null);
  assert.equal(buildBirrGateEndpoints('http://169.254.169.254/latest', 'BG-1'), null);

  assert.deepEqual(buildBirrGateEndpoints('https://api.birrgate.et', 'BG-99'), {
    initUrl: 'https://api.birrgate.et/api/v1/transaction/initialize',
    verifyUrl: 'https://api.birrgate.et/api/v1/transaction/verify/BG-99',
  });

  // Does not duplicate /api prefix
  assert.deepEqual(buildBirrGateEndpoints('https://birrgate.et/api/v1', 'BG-99'), {
    initUrl: 'https://birrgate.et/api/v1/transaction/initialize',
    verifyUrl: 'https://birrgate.et/api/v1/transaction/verify/BG-99',
  });

  // Preserves explicit /initiate endpoint URLs
  assert.deepEqual(buildBirrGateEndpoints('https://birrgate.et/api/payments/initiate', 'BG-99'), {
    initUrl: 'https://birrgate.et/api/payments/initiate',
    verifyUrl: 'https://birrgate.et/api/payments/verify/BG-99',
  });
});

test('buildBirrGateCandidateEndpoints provides fallback init routes without duplicates', () => {
  const candidates = buildBirrGateCandidateEndpoints('https://birrgate.et/api/v1', 'BG-50');
  assert.ok(candidates);
  assert.equal(candidates.initUrls[0], 'https://birrgate.et/api/v1/transaction/initialize');
  assert.ok(candidates.initUrls.includes('https://birrgate.et/api/v1/payments/initialize'));
  assert.ok(candidates.initUrls.includes('https://birrgate.et/api/v1/pay'));
  assert.equal(candidates.initUrls.some((u) => u.includes('/api/api/')), false);

  process.env.BIRR_GATE_INIT_PATH = '/api/v1/custom/collect';
  process.env.BIRR_GATE_VERIFY_PATH = '/api/v1/custom/status/:txRef';
  try {
    const custom = buildBirrGateCandidateEndpoints('https://birrgate.et/api/v1', 'BG-50');
    assert.ok(custom);
    assert.equal(custom.initUrls[0], 'https://birrgate.et/api/v1/custom/collect');
    assert.equal(custom.verifyUrls[0], 'https://birrgate.et/api/v1/custom/status/BG-50');
  } finally {
    delete process.env.BIRR_GATE_INIT_PATH;
    delete process.env.BIRR_GATE_VERIFY_PATH;
  }
});

test('initiateBirrGatePayment sends Chapa-compatible fields, falls back on 404, keeps awaiting_payment pending, and adopts gateway txRef', async () => {
  const prevUrl = process.env.BIRR_GATE_API_URL;
  const prevFetch = globalThis.fetch;
  const calledUrls: string[] = [];
  let sentBody: Record<string, unknown> | undefined;

  process.env.BIRR_GATE_API_URL = 'https://birrgate.example.com';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calledUrls.push(url);
    if (init?.body && typeof init.body === 'string') {
      sentBody = JSON.parse(init.body) as Record<string, unknown>;
    }
    if (url.endsWith('/api/payments/initiate')) {
      return new Response(
        JSON.stringify({
          status: 'success',
          data: {
            txRef: 'bg_tx_gateway_999',
            status: 'awaiting_payment',
            checkoutUrl: 'https://localhost:10000/pay/bg_tx_gateway_999?session=tok',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('Not found', { status: 404 });
  }) as typeof fetch;

  try {
    const res = await initiateBirrGatePayment({
      txRef: 'BG123456',
      waitlistId: 'wl-1',
      customerName: 'Selam Bekele',
      customerEmail: 'selam@example.com',
      customerPhone: '+251911000000',
      channel: 'telebirr',
      appBaseUrl: 'https://nocturne.example.com',
    });

    assert.equal(res.mode, 'live');
    assert.equal(res.alreadyPaid, false);
    assert.equal(res.txRef, 'bg_tx_gateway_999');
    assert.equal(
      res.checkoutUrl,
      'https://birrgate.example.com/pay/bg_tx_gateway_999?session=tok'
    );
    assert.equal(calledUrls[0], 'https://birrgate.example.com/api/v1/transaction/initialize');
    assert.ok(calledUrls.includes('https://birrgate.example.com/api/payments/initiate'));
    assert.ok(sentBody);
    const parsedBody = sentBody as Record<string, unknown>;
    assert.equal(parsedBody.first_name, 'Selam');
    assert.equal(parsedBody.last_name, 'Bekele');
    assert.equal(parsedBody.email, 'selam@example.com');
    assert.equal(parsedBody.tx_ref, 'BG123456');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevUrl === undefined) {
      delete process.env.BIRR_GATE_API_URL;
    } else {
      process.env.BIRR_GATE_API_URL = prevUrl;
    }
  }
});

test('verifyBirrGatePaymentWithGateway distinguishes envelope success from awaiting_payment and confirms paid gateway_status', async () => {
  const prevUrl = process.env.BIRR_GATE_API_URL;
  const prevFetch = globalThis.fetch;

  process.env.BIRR_GATE_API_URL = 'https://birrgate.example.com/api/v1';

  try {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          status: 'success',
          data: { txRef: 'bg_tx_1', status: 'awaiting_payment', amount: 50, currency: 'ETB' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const pendingRes = await verifyBirrGatePaymentWithGateway('bg_tx_1');
    assert.deepEqual(pendingRes, { paid: false, status: 'pending' });

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          status: 'success',
          data: {
            tx_ref: 'BG_516F2556BE9211C9',
            status: 'success',
            gateway_status: 'paid',
            receipt_number: 'BG-RCPT-1',
            reference: 'DLG6NK8C12',
            amount: 50,
            currency: 'ETB',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const paidRes = await verifyBirrGatePaymentWithGateway('BG_516F2556BE9211C9');
    assert.equal(paidRes.paid, true);
    assert.equal(paidRes.status, 'paid');
    assert.equal(paidRes.receiptNumber, 'BG-RCPT-1');
    assert.equal(paidRes.reference, 'DLG6NK8C12');

    globalThis.fetch = (async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    }) as typeof fetch;

    const timeoutRes = await verifyBirrGatePaymentWithGateway('BG_TIMEOUT_TEST');
    assert.deepEqual(timeoutRes, { paid: false, status: 'pending' });
  } finally {
    globalThis.fetch = prevFetch;
    if (prevUrl === undefined) {
      delete process.env.BIRR_GATE_API_URL;
    } else {
      process.env.BIRR_GATE_API_URL = prevUrl;
    }
  }
});

test('verifyBirrGateWebhookSignature validates HMAC-SHA256 signatures cleanly', () => {
  const secret = 'super-secret-key';
  const payload = JSON.stringify({ txRef: 'BG-123', status: 'paid', amount: 50 });
  const digest = crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');

  assert.equal(verifyBirrGateWebhookSignature(payload, digest, secret), true);
  assert.equal(verifyBirrGateWebhookSignature(payload, `sha256=${digest}`, secret), true);
  assert.equal(verifyBirrGateWebhookSignature(payload, 'deadbeef', secret), false);
  assert.equal(verifyBirrGateWebhookSignature(`${payload} `, digest, secret), false);
});

test('normalizeBirrGateChannel falls back safely to telebirr for unknown channels', () => {
  assert.equal(normalizeBirrGateChannel('CBEBIRR'), 'cbebirr');
  assert.equal(normalizeBirrGateChannel('unknown-wallet'), 'telebirr');
});
