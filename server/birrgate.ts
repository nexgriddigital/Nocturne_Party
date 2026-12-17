import crypto from 'node:crypto';

export const DEPOSIT_AMOUNT_ETB = 50;
export const DEPOSIT_CURRENCY = 'ETB';

export type BirrGateChannel = 'telebirr' | 'cbebirr' | 'mpesa' | 'card' | 'birrgate';

const ALLOWED_CHANNELS: ReadonlySet<BirrGateChannel> = new Set([
  'telebirr',
  'cbebirr',
  'mpesa',
  'card',
  'birrgate',
]);

export function normalizeBirrGateChannel(raw: unknown): BirrGateChannel {
  if (typeof raw === 'string') {
    const cleaned = raw.trim().toLowerCase() as BirrGateChannel;
    if (ALLOWED_CHANNELS.has(cleaned)) {
      return cleaned;
    }
  }
  return 'telebirr';
}

export function sanitizeExternalHttpUrl(
  rawUrl: unknown,
  fallbackOrigin?: string
): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    if (fallbackOrigin && trimmed.startsWith('/') && !trimmed.startsWith('//')) {
      const resolved = new URL(trimmed, fallbackOrigin);
      if (
        resolved.origin === fallbackOrigin &&
        (resolved.protocol === 'https:' || resolved.protocol === 'http:')
      ) {
        return resolved.toString();
      }
      return null;
    }
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (fallbackOrigin && isPrivateOrLoopbackHost(parsed.hostname)) {
      const fallback = new URL(fallbackOrigin);
      if (
        !isPrivateOrLoopbackHost(fallback.hostname) &&
        (fallback.protocol === 'https:' || fallback.protocol === 'http:')
      ) {
        return `${fallback.origin}${parsed.pathname}${parsed.search}`;
      }
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  // Block private IPv4 and link-local ranges (including 169.254.169.254 metadata)
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

const EXPLICIT_ENDPOINT_SUFFIX =
  /\/(initialize|initiate|init|checkout|pay|payments|payment|create|charge|deposit|deposits|transactions|orders|sessions|checkout-sessions|payment-links)$/i;

const ACTION_SUFFIX = /\/(initialize|initiate|init|checkout|pay|create|charge)$/i;
const API_PREFIX_SUFFIX = /\/(api|v1|v2|api\/v1|api\/v2)$/i;

function dedupeUrls(urls: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const url of urls) {
    if (!seen.has(url)) {
      seen.add(url);
      out.push(url);
    }
  }
  return out;
}

export function buildBirrGateEndpoints(
  configuredUrl: string,
  txRef: string
): { initUrl: string; verifyUrl: string } | null {
  const safeBase = sanitizeExternalHttpUrl(configuredUrl);
  if (!safeBase) return null;
  const parsed = new URL(safeBase);
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    return null;
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const encTx = encodeURIComponent(txRef);

  if (EXPLICIT_ENDPOINT_SUFFIX.test(cleanPath)) {
    const initUrl = `${parsed.origin}${cleanPath}${parsed.search}`;
    const baseRoot = cleanPath.replace(ACTION_SUFFIX, '');
    const verifyUrl = `${parsed.origin}${baseRoot}/verify/${encTx}`;
    return { initUrl, verifyUrl };
  }

  if (API_PREFIX_SUFFIX.test(cleanPath)) {
    return {
      initUrl: `${parsed.origin}${cleanPath}/transaction/initialize`,
      verifyUrl: `${parsed.origin}${cleanPath}/transaction/verify/${encTx}`,
    };
  }

  const segments = cleanPath.split('/').filter(Boolean);
  if (segments.length >= 2) {
    const initUrl = `${parsed.origin}${cleanPath}${parsed.search}`;
    const parent = `/${segments.slice(0, -1).join('/')}`;
    const verifyUrl = `${parsed.origin}${parent}/verify/${encTx}`;
    return { initUrl, verifyUrl };
  }

  const prefix = cleanPath === '/' ? '' : cleanPath;
  return {
    initUrl: `${parsed.origin}${prefix}/api/v1/transaction/initialize`,
    verifyUrl: `${parsed.origin}${prefix}/api/v1/transaction/verify/${encTx}`,
  };
}

export function buildBirrGateCandidateEndpoints(
  configuredUrl: string,
  txRef: string
): { initUrls: string[]; verifyUrls: string[] } | null {
  const primary = buildBirrGateEndpoints(configuredUrl, txRef);
  if (!primary) return null;

  const parsed = new URL(sanitizeExternalHttpUrl(configuredUrl)!);
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const origin = parsed.origin;
  const encTx = encodeURIComponent(txRef);

  const customInitPath = process.env.BIRR_GATE_INIT_PATH?.trim();
  const customVerifyPath = process.env.BIRR_GATE_VERIFY_PATH?.trim();

  const initUrls: string[] = [];
  const verifyUrls: string[] = [];

  if (customInitPath) {
    const normalized = customInitPath.startsWith('/') ? customInitPath : `/${customInitPath}`;
    initUrls.push(`${origin}${normalized}`);
  }
  if (customVerifyPath) {
    const normalized = customVerifyPath.startsWith('/') ? customVerifyPath : `/${customVerifyPath}`;
    const resolvedVerify = normalized.includes(':txRef')
      ? normalized.replace(':txRef', encTx)
      : `${normalized.replace(/\/+$/, '')}/${encTx}`;
    verifyUrls.push(`${origin}${resolvedVerify}`);
  }

  initUrls.push(primary.initUrl);
  verifyUrls.push(primary.verifyUrl);

  if (EXPLICIT_ENDPOINT_SUFFIX.test(cleanPath)) {
    const baseRoot = cleanPath.replace(ACTION_SUFFIX, '');
    const segments = cleanPath.split('/').filter(Boolean);
    const parent = segments.length > 1 ? `/${segments.slice(0, -1).join('/')}` : '';
    initUrls.push(
      `${origin}${cleanPath}/initialize`,
      `${origin}${cleanPath}/initiate`,
      `${origin}${cleanPath}/create`,
      `${origin}${baseRoot}/initialize`,
      `${origin}${baseRoot}/initiate`
    );
    if (parent) {
      initUrls.push(`${origin}${parent}/initialize`, `${origin}${parent}/initiate`);
    }
    verifyUrls.push(
      `${origin}${baseRoot}/verify/${encTx}`,
      `${origin}${baseRoot}/status/${encTx}`,
      `${origin}${baseRoot}/${encTx}`,
      `${origin}${cleanPath}/verify/${encTx}`,
      `${origin}${cleanPath}/${encTx}`
    );
  } else if (API_PREFIX_SUFFIX.test(cleanPath)) {
    initUrls.push(
      `${origin}${cleanPath}/transaction/initialize`,
      `${origin}${cleanPath}/transaction/initiate`,
      `${origin}${cleanPath}/transaction/create`,
      `${origin}${cleanPath}/transactions/initialize`,
      `${origin}${cleanPath}/transactions/initiate`,
      `${origin}${cleanPath}/transactions/create`,
      `${origin}${cleanPath}/payments/initialize`,
      `${origin}${cleanPath}/payments/initiate`,
      `${origin}${cleanPath}/payments/create`,
      `${origin}${cleanPath}/payments`,
      `${origin}${cleanPath}/payment/initialize`,
      `${origin}${cleanPath}/payment/initiate`,
      `${origin}${cleanPath}/pay/initialize`,
      `${origin}${cleanPath}/pay`,
      `${origin}${cleanPath}/sessions`,
      `${origin}${cleanPath}/checkout-sessions`,
      `${origin}${cleanPath}/checkout/initialize`,
      `${origin}/api/v1/transaction/initialize`,
      `${origin}/api/payments/initialize`
    );
    verifyUrls.push(
      `${origin}${cleanPath}/transaction/verify/${encTx}`,
      `${origin}${cleanPath}/transaction/status/${encTx}`,
      `${origin}${cleanPath}/transaction/${encTx}`,
      `${origin}${cleanPath}/transactions/verify/${encTx}`,
      `${origin}${cleanPath}/transactions/${encTx}`,
      `${origin}${cleanPath}/payments/verify/${encTx}`,
      `${origin}${cleanPath}/payments/status/${encTx}`,
      `${origin}${cleanPath}/payments/${encTx}`,
      `${origin}${cleanPath}/payment/verify/${encTx}`,
      `${origin}${cleanPath}/checkout/verify/${encTx}`,
      `${origin}${cleanPath}/checkout/${encTx}`,
      `${origin}${cleanPath}/verify/${encTx}`,
      `${origin}/api/v1/transaction/verify/${encTx}`
    );
  } else {
    const prefix = cleanPath === '/' ? '' : cleanPath;
    initUrls.push(
      `${origin}${prefix}/api/v1/transaction/initialize`,
      `${origin}${prefix}/api/v1/transaction/initiate`,
      `${origin}${prefix}/api/v1/transactions/initialize`,
      `${origin}${prefix}/api/v1/payments/initialize`,
      `${origin}${prefix}/api/v1/payments/initiate`,
      `${origin}${prefix}/api/v1/payments`,
      `${origin}${prefix}/api/payments/initialize`,
      `${origin}${prefix}/api/payments/initiate`,
      `${origin}${prefix}/api/payments`,
      `${origin}${prefix}/api/payment/initialize`,
      `${origin}${prefix}/api/payment/initiate`,
      `${origin}${prefix}/api/pay`,
      `${origin}${prefix}/api/checkout`,
      `${origin}${prefix}/transaction/initialize`,
      `${origin}${prefix}/payments/initialize`,
      `${origin}${prefix}/pay`,
      `${origin}${prefix}/checkout`,
      `${origin}${prefix}/initialize`
    );
    verifyUrls.push(
      `${origin}${prefix}/api/v1/transaction/verify/${encTx}`,
      `${origin}${prefix}/api/v1/transaction/status/${encTx}`,
      `${origin}${prefix}/api/v1/transaction/${encTx}`,
      `${origin}${prefix}/api/v1/transactions/verify/${encTx}`,
      `${origin}${prefix}/api/v1/transactions/${encTx}`,
      `${origin}${prefix}/api/v1/payments/verify/${encTx}`,
      `${origin}${prefix}/api/payments/verify/${encTx}`,
      `${origin}${prefix}/api/payments/status/${encTx}`,
      `${origin}${prefix}/api/payments/${encTx}`,
      `${origin}${prefix}/transaction/verify/${encTx}`,
      `${origin}${prefix}/payments/verify/${encTx}`,
      `${origin}${prefix}/verify/${encTx}`
    );
  }

  return {
    initUrls: dedupeUrls(initUrls),
    verifyUrls: dedupeUrls(verifyUrls),
  };
}

export function verifyBirrGateWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  secret: string
): boolean {
  if (!secret || !signatureHeader) return false;
  const provided = signatureHeader.trim().replace(/^sha256=/i, '');
  if (!/^[a-fA-F0-9]{64}$/.test(provided)) {
    return false;
  }
  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(rawBody, 'utf8')
    .digest('hex');
  const providedBuf = Buffer.from(provided.toLowerCase(), 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  return (
    providedBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(providedBuf, expectedBuf)
  );
}

export function getBirrGateConfigStatus(): {
  configured: boolean;
  webhookSecretConfigured: boolean;
} {
  return {
    configured: Boolean(process.env.BIRR_GATE_API_URL?.trim()),
    webhookSecretConfigured: Boolean(process.env.BIRR_GATE_WEBHOOK_SECRET?.trim()),
  };
}

export interface InitiateBirrGateParams {
  txRef: string;
  waitlistId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  channel: BirrGateChannel;
  appBaseUrl: string;
}

export interface InitiateBirrGateResult {
  mode: 'live' | 'sandbox';
  txRef: string;
  amount: number;
  currency: string;
  checkoutUrl: string | null;
  alreadyPaid: boolean;
}

export async function initiateBirrGatePayment(
  params: InitiateBirrGateParams
): Promise<InitiateBirrGateResult> {
  const configuredUrl = process.env.BIRR_GATE_API_URL?.trim();
  const apiKey = process.env.BIRR_GATE_API_KEY?.trim() || '';

  if (!configuredUrl) {
    return {
      mode: 'sandbox',
      txRef: params.txRef,
      amount: DEPOSIT_AMOUNT_ETB,
      currency: DEPOSIT_CURRENCY,
      checkoutUrl: null,
      alreadyPaid: false,
    };
  }

  const candidates = buildBirrGateCandidateEndpoints(configuredUrl, params.txRef);
  if (!candidates) {
    throw new Error('BIRR_GATE_API_URL must be a valid public HTTP(S) URL.');
  }

  const returnBase = sanitizeExternalHttpUrl(params.appBaseUrl) || '';
  const returnUrl = returnBase
    ? `${returnBase.replace(/\/+$/, '')}/?deposit_tx=${encodeURIComponent(params.txRef)}#waitlist`
    : undefined;
  const callbackUrl = returnBase
    ? `${returnBase.replace(/\/+$/, '')}/api/payments/birr-gate/webhook`
    : undefined;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
    headers['X-API-Key'] = apiKey;
  }

  const nameParts = params.customerName.trim().split(/\s+/).filter(Boolean);
  const firstName = nameParts[0] || 'Guest';
  const lastName = nameParts.slice(1).join(' ') || 'Attendee';
  const projectId = process.env.BIRR_GATE_PROJECT_ID?.trim();
  const telebirrNumber = process.env.BIRR_GATE_TELEBIRR_NUMBER?.trim();
  const telebirrName = process.env.BIRR_GATE_TELEBIRR_NAME?.trim();

  const bodyObj: Record<string, unknown> = {
    amount: DEPOSIT_AMOUNT_ETB,
    currency: DEPOSIT_CURRENCY,
    email: params.customerEmail,
    first_name: firstName,
    last_name: lastName,
    phone_number: params.customerPhone || undefined,
    tx_ref: params.txRef,
    txRef: params.txRef,
    description: 'Nocturne Waitlist Commitment Deposit (50 ETB)',
    channel: params.channel,
    callback_url: callbackUrl,
    return_url: returnUrl,
    callbackUrl,
    returnUrl,
    customer: {
      name: params.customerName,
      email: params.customerEmail,
      phone: params.customerPhone,
    },
    metadata: {
      waitlistId: params.waitlistId,
      purpose: 'waitlist_deposit',
    },
  };
  if (projectId) bodyObj.project_id = projectId;
  if (telebirrNumber) bodyObj.telebirr_number = telebirrNumber;
  if (telebirrName) bodyObj.telebirr_name = telebirrName;

  const payload = JSON.stringify(bodyObj);

  let matchedResponse: Response | null = null;
  let lastStatus = 404;
  let lastPath = '';
  const non404Errors: string[] = [];

  for (const initUrl of candidates.initUrls) {
    lastPath = new URL(initUrl).pathname;
    let response: Response;
    try {
      response = await fetch(initUrl, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(25000),
        body: payload,
      });
    } catch (err) {
      const isTimeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new Error(
        isTimeout
          ? 'Birr Gate gateway timed out (it may be waking up). Please wait a few seconds and try again.'
          : `Unable to reach Birr Gate gateway (${err instanceof Error ? err.message : 'network error'}).`
      );
    }

    lastStatus = response.status;
    if (response.ok) {
      matchedResponse = response;
      break;
    }

    if (response.status === 404 || response.status === 405) {
      continue;
    }

    let gatewayDetail = '';
    try {
      const rawErrText = await response.text();
      if (rawErrText) {
        try {
          const parsedErr = JSON.parse(rawErrText) as Record<string, unknown>;
          const candidateMsg =
            parsedErr.message ?? parsedErr.error ?? parsedErr.detail ?? parsedErr.errors;
          gatewayDetail =
            typeof candidateMsg === 'string'
              ? candidateMsg
              : candidateMsg
                ? JSON.stringify(candidateMsg)
                : rawErrText;
        } catch {
          gatewayDetail = rawErrText;
        }
      }
    } catch {
      // Ignore body read failures
    }
    const cleanDetail = gatewayDetail.replace(/\s+/g, ' ').trim().slice(0, 200);
    console.error(
      `[birr-gate] Gateway returned ${response.status} on ${lastPath}: ${cleanDetail || '(empty body)'}`
    );

    const formattedErr = cleanDetail
      ? `Birr Gate (${response.status} on ${lastPath}): ${cleanDetail}`
      : `Birr Gate gateway responded with status ${response.status} on ${lastPath}.`;
    non404Errors.push(formattedErr);

    // Stop immediately on authentication errors; on 400 keep probing remaining candidate endpoints
    if (response.status === 401 || response.status === 403) {
      throw new Error(formattedErr);
    }
  }

  if (!matchedResponse) {
    if (non404Errors.length > 0) {
      throw new Error(non404Errors.join(' | '));
    }
    throw new Error(
      `Birr Gate gateway returned status ${lastStatus} (last tried ${lastPath}). Verify BIRR_GATE_API_URL in Settings → Secrets.`
    );
  }

  const data = (await matchedResponse.json()) as Record<string, unknown>;
  const nested =
    data.data && typeof data.data === 'object' && !Array.isArray(data.data)
      ? (data.data as Record<string, unknown>)
      : null;

  const rawCheckoutUrl =
    data.checkoutUrl ??
    data.checkout_url ??
    data.paymentUrl ??
    data.payment_url ??
    data.redirectUrl ??
    data.redirect_url ??
    nested?.checkoutUrl ??
    nested?.checkout_url ??
    nested?.payment_url;

  const gatewayOrigin = new URL(candidates.initUrls[0]).origin;
  const checkoutUrl = sanitizeExternalHttpUrl(rawCheckoutUrl, gatewayOrigin);

  const returnedTxRefRaw =
    nested?.txRef ??
    nested?.tx_ref ??
    nested?.reference ??
    nested?.transactionRef ??
    data.txRef ??
    data.tx_ref ??
    data.reference;
  const resolvedTxRef =
    typeof returnedTxRefRaw === 'string' && /^[A-Z0-9_-]{4,80}$/i.test(returnedTxRefRaw.trim())
      ? returnedTxRefRaw.trim()
      : params.txRef;

  const rawStatus = String(
    nested?.status ??
      nested?.paymentStatus ??
      nested?.payment_status ??
      data.paymentStatus ??
      data.payment_status ??
      (nested ? '' : data.status) ??
      ''
  ).toLowerCase();

  const alreadyPaid =
    rawStatus === 'paid' ||
    rawStatus === 'completed' ||
    rawStatus === 'settled' ||
    (rawStatus === 'success' && !checkoutUrl);

  return {
    mode: 'live',
    txRef: resolvedTxRef,
    amount: DEPOSIT_AMOUNT_ETB,
    currency: DEPOSIT_CURRENCY,
    checkoutUrl,
    alreadyPaid,
  };
}

export interface BirrGateVerificationResult {
  paid: boolean;
  status: 'paid' | 'pending' | 'failed';
  receiptNumber?: string;
  reference?: string;
  confirmedAt?: string;
  customerName?: string;
  gatewayStatus?: string;
  raw?: Record<string, unknown>;
}

export async function verifyBirrGatePaymentWithGateway(
  txRef: string
): Promise<BirrGateVerificationResult> {
  const configuredUrl = process.env.BIRR_GATE_API_URL?.trim();
  const apiKey = process.env.BIRR_GATE_API_KEY?.trim() || '';

  if (!configuredUrl) {
    // Sandbox mode when no custom Birr Gate URL is configured
    return { paid: true, status: 'paid' };
  }

  const candidates = buildBirrGateCandidateEndpoints(configuredUrl, txRef);
  if (!candidates) {
    throw new Error('BIRR_GATE_API_URL must be a valid public HTTP(S) URL.');
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
    headers['x-api-key'] = apiKey;
    headers['X-API-Key'] = apiKey;
  }

  let matchedResponse: Response | null = null;
  let lastTriedUrl = '';
  for (const verifyUrl of candidates.verifyUrls) {
    lastTriedUrl = verifyUrl;
    let response: Response;
    try {
      response = await fetch(verifyUrl, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(25000),
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'network error';
      console.warn(`[birr-gate verify] transient error on ${verifyUrl}: ${reason}`);
      return { paid: false, status: 'pending' };
    }
    if (response.status === 404 || response.status === 405) {
      continue;
    }
    matchedResponse = response;
    break;
  }

  if (!matchedResponse || !matchedResponse.ok) {
    const errText = matchedResponse ? await matchedResponse.text() : 'No response';
    console.warn(
      `[birr-gate verify] pending on ${lastTriedUrl} status=${matchedResponse?.status}: ${errText.slice(0, 200)}`
    );
    return { paid: false, status: 'pending' };
  }

  const rawJsonText = await matchedResponse.text();
  console.log(`[birr-gate verify] succeeded on ${lastTriedUrl} body: ${rawJsonText}`);
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(rawJsonText) as Record<string, unknown>;
  } catch {
    console.error('[birr-gate verify] failed to parse JSON:', rawJsonText);
  }
  const nested =
    data.data && typeof data.data === 'object' && !Array.isArray(data.data)
      ? (data.data as Record<string, unknown>)
      : null;

  const rawStatus = String(
    nested?.status ??
      nested?.paymentStatus ??
      nested?.payment_status ??
      data.paymentStatus ??
      data.payment_status ??
      data.status ??
      ''
  ).toLowerCase();

  const gatewayStatus = String(
    nested?.gateway_status ??
      data.gateway_status ??
      nested?.gatewayStatus ??
      data.gatewayStatus ??
      ''
  ).toLowerCase();

  const amount = Number(nested?.amount ?? data.amount ?? DEPOSIT_AMOUNT_ETB);
  const currency = String(nested?.currency ?? data.currency ?? DEPOSIT_CURRENCY).toUpperCase();
  const explicitPaidFlag = nested?.paid === true || data.paid === true;

  const receiptNumber =
    typeof nested?.receipt_number === 'string'
      ? nested.receipt_number
      : typeof data.receipt_number === 'string'
        ? data.receipt_number
        : undefined;

  const reference =
    typeof nested?.reference === 'string'
      ? nested.reference
      : typeof data.reference === 'string'
        ? data.reference
        : undefined;

  const confirmedAt =
    typeof nested?.confirmed_at === 'string'
      ? nested.confirmed_at
      : typeof data.confirmed_at === 'string'
        ? data.confirmed_at
        : undefined;

  const customerName =
    typeof nested?.customer_name === 'string'
      ? nested.customer_name
      : typeof data.customer_name === 'string'
        ? data.customer_name
        : undefined;

  const isPendingGatewayStatus =
    gatewayStatus === 'awaiting_payment' ||
    gatewayStatus === 'pending' ||
    gatewayStatus === 'initiated' ||
    gatewayStatus === 'unpaid' ||
    gatewayStatus === 'processing';

  const isFailedStatus =
    rawStatus === 'failed' ||
    rawStatus === 'cancelled' ||
    rawStatus === 'declined' ||
    rawStatus === 'expired' ||
    gatewayStatus === 'failed' ||
    gatewayStatus === 'cancelled' ||
    gatewayStatus === 'declined' ||
    gatewayStatus === 'expired';

  const isConfirmedPaid =
    !isPendingGatewayStatus &&
    !isFailedStatus &&
    (explicitPaidFlag ||
      gatewayStatus === 'paid' ||
      gatewayStatus === 'completed' ||
      gatewayStatus === 'settled' ||
      gatewayStatus === 'confirmed' ||
      gatewayStatus === 'success' ||
      rawStatus === 'paid' ||
      rawStatus === 'completed' ||
      rawStatus === 'settled' ||
      rawStatus === 'confirmed' ||
      (rawStatus === 'success' && (nested ? Boolean(nested.status) : true)));

  if (
    isConfirmedPaid &&
    Number.isFinite(amount) &&
    amount >= DEPOSIT_AMOUNT_ETB &&
    currency === DEPOSIT_CURRENCY
  ) {
    return {
      paid: true,
      status: 'paid',
      receiptNumber,
      reference,
      confirmedAt,
      customerName,
      gatewayStatus: gatewayStatus || rawStatus,
      raw: nested || data,
    };
  }

  if (isFailedStatus) {
    return {
      paid: false,
      status: 'failed',
    };
  }

  return {
    paid: false,
    status: 'pending',
  };
}

