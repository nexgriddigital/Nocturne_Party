import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  claimOrganizerPasscode,
  closeStore,
  createWaitlistEntry,
  deleteWaitlistEntry,
  getEventConfig,
  getOrganizerAuthRecord,
  getStorageStatus,
  getWaitlistEntryByEmail,
  getWaitlistEntryById,
  getWaitlistEntryByTxRef,
  getWaitlistPosition,
  initStore,
  listWaitlistEntries,
  reconnectMongoDb,
  saveEventConfig,
  updateWaitlistEntryDeposit,
  updateWaitlistEntryStatus,
  verifyOrganizerPasscode,
} from './server/store.ts';
import {
  DEPOSIT_AMOUNT_ETB,
  DEPOSIT_CURRENCY,
  getBirrGateConfigStatus,
  initiateBirrGatePayment,
  normalizeBirrGateChannel,
  verifyBirrGatePaymentWithGateway,
  verifyBirrGateWebhookSignature,
} from './server/birrgate.ts';
import {
  validateEventConfigUpdate,
  validateStatusUpdate,
  validateWaitlistPayload,
} from './server/validation.ts';
import type { DepositStatus, PublicEventResponse, TierDemandSummary } from './src/types/event.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const SESSION_SECRET =
  process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

function signOrganizerToken(): string {
  const payload = Buffer.from(
    JSON.stringify({ role: 'organizer', exp: Date.now() + TOKEN_TTL_MS }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyOrganizerToken(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return false;
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      role?: string;
      exp?: number;
    };
    return decoded.role === 'organizer' && typeof decoded.exp === 'number' && decoded.exp > Date.now();
  } catch {
    return false;
  }
}

function requireOrganizer(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Organizer authentication required.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!verifyOrganizerToken(token)) {
    res.status(401).json({ error: 'Organizer session expired or invalid.' });
    return;
  }
  next();
}

async function startServer() {
  await initStore();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  const allowedOrigins = new Set(
    (process.env.CORS_ORIGINS || '')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );
  if (process.env.APP_URL?.trim()) {
    try {
      allowedOrigins.add(new URL(process.env.APP_URL.trim()).origin);
    } catch {
      // ignore invalid APP_URL
    }
  }
  const allowAnyOrigin = allowedOrigins.has('*');

  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin?.trim().replace(/\/+$/, '');
    if (origin && (allowAnyOrigin || allowedOrigins.has(origin))) {
      res.setHeader('Access-Control-Allow-Origin', allowAnyOrigin ? '*' : origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(
    express.json({
      limit: '100kb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );

  // Healthcheck for CI smoke checks, Docker, and cloud load balancers
  app.get('/api/health', (_req: Request, res: Response) => {
    const storage = getStorageStatus();
    res.json({
      ok: true,
      status: 'ok',
      uptimeSeconds: Math.round(process.uptime()),
      storage: storage.mode,
    });
  });

  // Public event & aggregate demand (no guest PII exposed)
  app.get('/api/event', async (_req: Request, res: Response) => {
    try {
      const [config, entries] = await Promise.all([getEventConfig(), listWaitlistEntries()]);
      const byTier: Record<string, TierDemandSummary> = {};
      for (const tier of config.tiers) {
        byTier[tier.id] = {
          tierId: tier.id,
          signups: 0,
          requestedGuests: 0,
          confirmedGuests: 0,
        };
      }

      let totalSignups = 0;
      let totalRequestedGuests = 0;
      for (const entry of entries) {
        if (entry.status === 'declined') continue;
        totalSignups += 1;
        totalRequestedGuests += entry.partySize;
        if (byTier[entry.tierId]) {
          byTier[entry.tierId].signups += 1;
          byTier[entry.tierId].requestedGuests += entry.partySize;
          if (entry.status === 'confirmed') {
            byTier[entry.tierId].confirmedGuests += entry.partySize;
          }
        }
      }

      const payload: PublicEventResponse = {
        config: {
          title: config.title,
          subtitle: config.subtitle,
          dateLabel: config.dateLabel,
          timeLabel: config.timeLabel,
          venueNeighborhood: config.venueNeighborhood,
          entryPolicy: config.entryPolicy,
          totalCapacity: config.totalCapacity,
          tiers: config.tiers,
        },
        demand: {
          totalSignups,
          totalRequestedGuests,
          byTier,
        },
      };
      res.json(payload);
    } catch (err) {
      console.error('[api/event] error:', err);
      res.status(500).json({ error: 'Failed to load event details.' });
    }
  });

  // Public waitlist signup
  app.post('/api/waitlist', async (req: Request, res: Response) => {
    try {
      const config = await getEventConfig();
      const allowedTierIds = config.tiers.map((t) => t.id);
      const validation = validateWaitlistPayload(req.body, allowedTierIds);
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }

      const created = await createWaitlistEntry(validation.data);
      if (!created.ok) {
        const existing = await getWaitlistEntryByEmail(validation.data.email);
        if (existing) {
          const selectedTier = config.tiers.find((t) => t.id === existing.tierId);
          const position = await getWaitlistPosition(existing.id);
          res.status(409).json({
            error: created.error,
            existingEntry: {
              id: existing.id,
              name: existing.name,
              tierName: selectedTier?.name ?? existing.tierId,
              partySize: existing.partySize,
              estimatedTotal: (selectedTier?.price ?? 0) * existing.partySize,
              position,
              depositAmount: existing.depositAmount ?? DEPOSIT_AMOUNT_ETB,
              depositStatus: existing.depositStatus ?? 'unpaid',
              txRef: existing.depositTxRef,
              depositPaidAt: existing.depositPaidAt,
            },
          });
          return;
        }
        res.status(409).json({ error: created.error });
        return;
      }

      const selectedTier = config.tiers.find((t) => t.id === created.entry.tierId);
      res.status(201).json({
        id: created.entry.id,
        name: created.entry.name,
        tierName: selectedTier?.name ?? created.entry.tierId,
        partySize: created.entry.partySize,
        estimatedTotal: (selectedTier?.price ?? 0) * created.entry.partySize,
        position: created.position,
        depositAmount: DEPOSIT_AMOUNT_ETB,
        depositStatus: created.entry.depositStatus ?? 'unpaid',
        createdAt: created.entry.createdAt,
      });
    } catch (err) {
      console.error('[api/waitlist] error:', err);
      res.status(500).json({ error: 'Unable to save waitlist reservation.' });
    }
  });

  // Public waitlist reservation lookup by email
  app.post('/api/waitlist/lookup', async (req: Request, res: Response) => {
    try {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        res.status(400).json({ error: 'Valid email address is required.' });
        return;
      }
      const existing = await getWaitlistEntryByEmail(email);
      if (!existing) {
        res.status(404).json({ error: 'No waitlist reservation found for this email address.' });
        return;
      }

      // Check live status if pending and txRef exists
      if (existing.depositStatus !== 'paid' && existing.depositTxRef && getBirrGateConfigStatus().configured) {
        const verification = await verifyBirrGatePaymentWithGateway(existing.depositTxRef);
        if (verification.paid) {
          const paidAt = verification.confirmedAt || new Date().toISOString();
          await updateWaitlistEntryDeposit(existing.id, {
            depositStatus: 'paid',
            depositAmount: DEPOSIT_AMOUNT_ETB,
            depositTxRef: existing.depositTxRef,
            depositPaidAt: paidAt,
            depositReceipt: verification.receiptNumber,
            depositGatewayRef: verification.reference,
          });
          existing.depositStatus = 'paid';
          existing.depositPaidAt = paidAt;
          existing.depositReceipt = verification.receiptNumber;
          existing.depositGatewayRef = verification.reference;
        }
      }

      const [config, position] = await Promise.all([
        getEventConfig(),
        getWaitlistPosition(existing.id),
      ]);
      const selectedTier = config.tiers.find((t) => t.id === existing.tierId);

      res.json({
        id: existing.id,
        name: existing.name,
        email: existing.email,
        tierName: selectedTier?.name ?? existing.tierId,
        partySize: existing.partySize,
        estimatedTotal: (selectedTier?.price ?? 0) * existing.partySize,
        position,
        depositAmount: existing.depositAmount ?? DEPOSIT_AMOUNT_ETB,
        depositStatus: existing.depositStatus ?? 'unpaid',
        txRef: existing.depositTxRef,
        depositPaidAt: existing.depositPaidAt,
        depositReceipt: existing.depositReceipt,
      });
    } catch (err) {
      console.error('[api/waitlist/lookup] error:', err);
      res.status(500).json({ error: 'Unable to look up waitlist reservation.' });
    }
  });

  // Birr Gate: Initiate 50 ETB waitlist commitment deposit
  app.post('/api/payments/birr-gate/initiate', async (req: Request, res: Response) => {
    try {
      const waitlistId =
        typeof req.body?.waitlistId === 'string' ? req.body.waitlistId.trim() : '';
      if (!waitlistId || !/^[a-zA-Z0-9-]+$/.test(waitlistId)) {
        res.status(400).json({ error: 'Valid waitlist reservation ID is required.' });
        return;
      }

      const entry = await getWaitlistEntryById(waitlistId);
      if (!entry) {
        res.status(404).json({ error: 'Waitlist reservation not found.' });
        return;
      }
      if (entry.depositStatus === 'paid') {
        res.status(409).json({
          error: 'The 50 ETB deposit has already been paid for this registration.',
        });
        return;
      }

      const channel = normalizeBirrGateChannel(req.body?.channel);
      const rawPhone =
        typeof req.body?.phoneNumber === 'string'
          ? req.body.phoneNumber.trim().slice(0, 32)
          : entry.handleOrPhone;
      const txRef = `BG_${crypto.randomBytes(8).toString('hex').toUpperCase()}`;

      const appBaseUrl =
        process.env.APP_URL?.trim() ||
        process.env.RENDER_EXTERNAL_URL?.trim() ||
        `${req.protocol}://${req.get('host') ?? `localhost:${PORT}`}`;

      const gatewayResult = await initiateBirrGatePayment({
        txRef,
        waitlistId: entry.id,
        customerName: entry.name,
        customerEmail: entry.email,
        customerPhone: rawPhone || '',
        channel,
        appBaseUrl,
      });

      const nextStatus = gatewayResult.alreadyPaid ? 'paid' : 'pending';
      await updateWaitlistEntryDeposit(entry.id, {
        depositStatus: nextStatus,
        depositAmount: DEPOSIT_AMOUNT_ETB,
        depositTxRef: gatewayResult.txRef,
        depositChannel: channel,
        depositPaidAt: gatewayResult.alreadyPaid ? new Date().toISOString() : undefined,
      });

      res.json({
        mode: gatewayResult.mode,
        txRef: gatewayResult.txRef,
        amount: DEPOSIT_AMOUNT_ETB,
        currency: DEPOSIT_CURRENCY,
        channel,
        checkoutUrl: gatewayResult.checkoutUrl,
        depositStatus: nextStatus,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to reach Birr Gate payment gateway.';
      console.error('[api/payments/birr-gate/initiate] error:', msg);
      res.status(502).json({ error: msg });
    }
  });

  // Birr Gate: Verify 50 ETB deposit payment
  app.post('/api/payments/birr-gate/verify', async (req: Request, res: Response) => {
    try {
      const waitlistId =
        typeof req.body?.waitlistId === 'string' ? req.body.waitlistId.trim() : '';
      const txRef = typeof req.body?.txRef === 'string' ? req.body.txRef.trim() : '';

      if (
        !waitlistId ||
        !/^[a-zA-Z0-9-]+$/.test(waitlistId) ||
        !txRef ||
        !/^[A-Z0-9_-]+$/i.test(txRef)
      ) {
        res.status(400).json({ error: 'Valid waitlist ID and transaction reference are required.' });
        return;
      }

      const entry = await getWaitlistEntryById(waitlistId);
      if (!entry) {
        res.status(404).json({ error: 'Waitlist reservation not found.' });
        return;
      }
      if (entry.depositTxRef !== txRef) {
        res.status(403).json({ error: 'Transaction reference does not match this registration.' });
        return;
      }

      if (entry.depositStatus === 'paid') {
        res.json({
          paid: true,
          depositStatus: 'paid',
          depositAmount: entry.depositAmount ?? DEPOSIT_AMOUNT_ETB,
          txRef,
          paidAt: entry.depositPaidAt,
          receiptNumber: entry.depositReceipt,
          reference: entry.depositGatewayRef,
        });
        return;
      }

      const verification = await verifyBirrGatePaymentWithGateway(txRef);
      if (verification.paid) {
        const paidAt = verification.confirmedAt || new Date().toISOString();
        const updated = await updateWaitlistEntryDeposit(entry.id, {
          depositStatus: 'paid',
          depositAmount: DEPOSIT_AMOUNT_ETB,
          depositTxRef: txRef,
          depositPaidAt: paidAt,
          depositReceipt: verification.receiptNumber,
          depositGatewayRef: verification.reference,
        });
        res.json({
          paid: true,
          depositStatus: 'paid',
          depositAmount: DEPOSIT_AMOUNT_ETB,
          txRef,
          paidAt,
          receiptNumber: verification.receiptNumber,
          reference: verification.reference,
          entry: updated,
        });
        return;
      }

      if (verification.status === 'failed') {
        await updateWaitlistEntryDeposit(entry.id, { depositStatus: 'failed' });
        res.status(402).json({
          paid: false,
          depositStatus: 'failed',
          error: 'Birr Gate reported that the payment was cancelled or failed.',
          details: verification,
        });
        return;
      }

      res.status(202).json({
        paid: false,
        depositStatus: 'pending',
        message: 'Waiting for Birr Gate payment confirmation.',
        gateway: verification,
      });
    } catch (err) {
      console.error('[api/payments/birr-gate/verify] error:', err);
      res.status(502).json({ error: 'Could not verify payment with Birr Gate.', details: String(err) });
    }
  });

  // Birr Gate: Redirect /orders/success back to the waitlist deposit confirmation
  app.get('/orders/success', (req: Request, res: Response) => {
    const rawTx = req.query.tx_ref || req.query.txRef || req.query.deposit_tx || '';
    const tx = typeof rawTx === 'string' ? rawTx.trim() : '';
    const queryPart = tx ? `?deposit_tx=${encodeURIComponent(tx)}` : '';
    res.redirect(302, `/${queryPart}#waitlist`);
  });

  // Birr Gate: Server-to-server webhook callback (with dashboard aliases)
  app.post(
    ['/api/payments/birr-gate/webhook', '/api/webhooks/birrgate', '/api/webhook/birrgate'],
    async (req: Request, res: Response) => {
    try {
      const gatewayStatusConfig = getBirrGateConfigStatus();
      const webhookSecret = process.env.BIRR_GATE_WEBHOOK_SECRET?.trim() || '';
      const rawBody =
        (req as Request & { rawBody?: string }).rawBody ?? JSON.stringify(req.body ?? {});

      if (gatewayStatusConfig.configured && !webhookSecret) {
        res.status(503).json({ error: 'Birr Gate webhook secret is not configured.' });
        return;
      }

      if (webhookSecret) {
        const sigHeader =
          (req.headers['x-birrgate-signature'] as string | undefined) ||
          (req.headers['x-signature'] as string | undefined);
        if (!verifyBirrGateWebhookSignature(rawBody, sigHeader, webhookSecret)) {
          res.status(401).json({ error: 'Invalid Birr Gate webhook signature.' });
          return;
        }
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const nested =
        body.data && typeof body.data === 'object' && !Array.isArray(body.data)
          ? (body.data as Record<string, unknown>)
          : null;
      const rawTxRef = nested?.txRef ?? nested?.tx_ref ?? body.txRef ?? body.tx_ref;
      const txRef = typeof rawTxRef === 'string' ? rawTxRef.trim() : '';
      const rawStatus = String(
        nested?.status ?? body.paymentStatus ?? (nested ? '' : body.status) ?? ''
      ).toLowerCase();
      const gatewayStatus = String(
        nested?.gateway_status ?? body.gateway_status ?? nested?.gatewayStatus ?? ''
      ).toLowerCase();
      const amount = Number(nested?.amount ?? body.amount ?? DEPOSIT_AMOUNT_ETB);
      const currency = String(nested?.currency ?? body.currency ?? DEPOSIT_CURRENCY).toUpperCase();

      if (!txRef) {
        res.status(400).json({ error: 'Missing txRef.' });
        return;
      }

      const entry = await getWaitlistEntryByTxRef(txRef);
      if (!entry) {
        res.status(404).json({ error: 'Reservation for txRef not found.' });
        return;
      }

      const isPaid =
        gatewayStatus === 'paid' ||
        gatewayStatus === 'completed' ||
        gatewayStatus === 'success' ||
        rawStatus === 'paid' ||
        rawStatus === 'completed' ||
        rawStatus === 'settled' ||
        rawStatus === 'confirmed' ||
        rawStatus === 'success';

      if (
        isPaid &&
        Number.isFinite(amount) &&
        amount >= DEPOSIT_AMOUNT_ETB &&
        currency === DEPOSIT_CURRENCY
      ) {
        const receiptNumber =
          typeof nested?.receipt_number === 'string'
            ? nested.receipt_number
            : typeof body.receipt_number === 'string'
              ? body.receipt_number
              : undefined;
        const reference =
          typeof nested?.reference === 'string'
            ? nested.reference
            : typeof body.reference === 'string'
              ? body.reference
              : undefined;

        await updateWaitlistEntryDeposit(entry.id, {
          depositStatus: 'paid',
          depositAmount: DEPOSIT_AMOUNT_ETB,
          depositTxRef: txRef,
          depositPaidAt: new Date().toISOString(),
          depositReceipt: receiptNumber,
          depositGatewayRef: reference,
        });
        res.json({ received: true, depositStatus: 'paid' });
        return;
      }

      if (rawStatus === 'failed' || rawStatus === 'cancelled' || rawStatus === 'declined' || gatewayStatus === 'failed') {
        await updateWaitlistEntryDeposit(entry.id, { depositStatus: 'failed' });
      }
      res.json({ received: true, depositStatus: entry.depositStatus ?? 'pending' });
    } catch (err) {
      console.error('[api/payments/birr-gate/webhook] error:', err);
      res.status(500).json({ error: 'Webhook processing failed.' });
    }
  });

  // Birr Gate: Safe redirect return lookup (no PII exposed)
  app.get('/api/payments/birr-gate/status/:txRef', async (req: Request, res: Response) => {
    try {
      const txRef = typeof req.params.txRef === 'string' ? req.params.txRef.trim() : '';
      if (!txRef || !/^[A-Z0-9_-]+$/i.test(txRef)) {
        res.status(400).json({ error: 'Invalid transaction reference.' });
        return;
      }
      const entry = await getWaitlistEntryByTxRef(txRef);
      if (!entry) {
        res.status(404).json({ error: 'Transaction not found.' });
        return;
      }

      if (entry.depositStatus !== 'paid' && getBirrGateConfigStatus().configured) {
        const verification = await verifyBirrGatePaymentWithGateway(txRef);
        if (verification.paid) {
          const paidAt = verification.confirmedAt || new Date().toISOString();
          await updateWaitlistEntryDeposit(entry.id, {
            depositStatus: 'paid',
            depositAmount: DEPOSIT_AMOUNT_ETB,
            depositTxRef: txRef,
            depositPaidAt: paidAt,
            depositReceipt: verification.receiptNumber,
            depositGatewayRef: verification.reference,
          });
          entry.depositStatus = 'paid';
          entry.depositPaidAt = paidAt;
          entry.depositReceipt = verification.receiptNumber;
          entry.depositGatewayRef = verification.reference;
        }
      }

      const [config, position] = await Promise.all([
        getEventConfig(),
        getWaitlistPosition(entry.id),
      ]);
      const tier = config.tiers.find((t) => t.id === entry.tierId);
      res.json({
        id: entry.id,
        name: entry.name,
        tierName: tier?.name ?? entry.tierId,
        partySize: entry.partySize,
        estimatedTotal: (tier?.price ?? 0) * entry.partySize,
        position,
        depositAmount: entry.depositAmount ?? DEPOSIT_AMOUNT_ETB,
        depositStatus: entry.depositStatus ?? 'unpaid',
        txRef,
        depositPaidAt: entry.depositPaidAt,
        depositReceipt: entry.depositReceipt,
      });
    } catch (err) {
      console.error('[api/payments/birr-gate/status] error:', err);
      res.status(500).json({ error: 'Unable to check deposit status.' });
    }
  });

  // Organizer auth status
  app.get('/api/organizer/auth-status', async (_req: Request, res: Response) => {
    const configuredByEnv = Boolean(process.env.ORGANIZER_PASSCODE?.trim());
    const claimed = configuredByEnv || Boolean(await getOrganizerAuthRecord());
    res.json({ configuredByEnv, claimed });
  });

  // One-time first-run passcode claim when ORGANIZER_PASSCODE env is unset
  app.post('/api/organizer/claim', async (req: Request, res: Response) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 6 || passcode.length > 64) {
      res.status(400).json({ error: 'Passcode must be between 6 and 64 characters.' });
      return;
    }

    const result = await claimOrganizerPasscode(passcode);
    if (!result.ok) {
      res.status(409).json({ error: result.error });
      return;
    }

    res.status(201).json({ token: signOrganizerToken() });
  });

  // Organizer login
  app.post('/api/organizer/login', async (req: Request, res: Response) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode) {
      res.status(400).json({ error: 'Passcode is required.' });
      return;
    }

    const valid = await verifyOrganizerPasscode(passcode);
    if (!valid) {
      res.status(401).json({ error: 'Incorrect organizer passcode.' });
      return;
    }

    res.json({ token: signOrganizerToken() });
  });

  // Protected organizer dashboard payload
  app.get('/api/organizer/dashboard', requireOrganizer, async (_req: Request, res: Response) => {
    try {
      const [config, entries] = await Promise.all([getEventConfig(), listWaitlistEntries()]);
      const paidCount = entries.filter((e) => e.depositStatus === 'paid').length;
      const pendingCount = entries.filter((e) => e.depositStatus === 'pending').length;
      const unpaidCount = entries.filter((e) => !e.depositStatus || e.depositStatus === 'unpaid').length;
      const totalPaidDepositsEtb = entries.reduce(
        (sum, e) => (e.depositStatus === 'paid' ? sum + (e.depositAmount ?? DEPOSIT_AMOUNT_ETB) : sum),
        0
      );

      res.json({
        config,
        entries,
        storage: getStorageStatus(),
        birrGate: getBirrGateConfigStatus(),
        depositsSummary: {
          paidCount,
          pendingCount,
          unpaidCount,
          totalPaidDepositsEtb,
          totalGuests: entries.length,
        },
      });
    } catch (err) {
      console.error('[api/organizer/dashboard] error:', err);
      res.status(500).json({ error: 'Failed to load organizer dashboard.' });
    }
  });

  // Protected MongoDB reconnect trigger
  app.post('/api/organizer/reconnect-db', requireOrganizer, async (_req: Request, res: Response) => {
    try {
      const storage = await reconnectMongoDb();
      const [config, entries] = await Promise.all([getEventConfig(), listWaitlistEntries()]);
      res.json({ storage, config, entries });
    } catch (err) {
      console.error('[api/organizer/reconnect-db] error:', err);
      res.status(500).json({ error: 'Failed to retry MongoDB connection.' });
    }
  });

  // Protected event config, tiers, expenses & scenario update
  app.put('/api/organizer/config', requireOrganizer, async (req: Request, res: Response) => {
    try {
      const validation = validateEventConfigUpdate(req.body);
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }
      const saved = await saveEventConfig(validation.data);
      res.json({ config: saved });
    } catch (err) {
      console.error('[api/organizer/config] error:', err);
      res.status(500).json({ error: 'Failed to update event configuration.' });
    }
  });

  // Protected waitlist status update
  app.patch('/api/organizer/waitlist/:id', requireOrganizer, async (req: Request, res: Response) => {
    try {
      const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!id || !/^[a-zA-Z0-9-]+$/.test(id)) {
        res.status(400).json({ error: 'Invalid guest identifier.' });
        return;
      }
      const validation = validateStatusUpdate(req.body);
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }
      const updated = await updateWaitlistEntryStatus(id, validation.status);
      if (!updated) {
        res.status(404).json({ error: 'Waitlist entry not found.' });
        return;
      }
      res.json({ entry: updated });
    } catch (err) {
      console.error('[api/organizer/waitlist PATCH] error:', err);
      res.status(500).json({ error: 'Failed to update guest status.' });
    }
  });

  // Protected: Organizer live deposit check with Birr Gate
  app.post('/api/organizer/waitlist/:id/verify-deposit', requireOrganizer, async (req: Request, res: Response) => {
    try {
      const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!id || !/^[a-zA-Z0-9-]+$/.test(id)) {
        res.status(400).json({ error: 'Invalid guest identifier.' });
        return;
      }
      const entry = await getWaitlistEntryById(id);
      if (!entry) {
        res.status(404).json({ error: 'Waitlist entry not found.' });
        return;
      }
      if (!entry.depositTxRef) {
        res.status(400).json({ error: 'No transaction reference found for this guest.' });
        return;
      }

      const verification = await verifyBirrGatePaymentWithGateway(entry.depositTxRef);
      if (verification.paid) {
        const paidAt = verification.confirmedAt || new Date().toISOString();
        const updated = await updateWaitlistEntryDeposit(entry.id, {
          depositStatus: 'paid',
          depositAmount: DEPOSIT_AMOUNT_ETB,
          depositTxRef: entry.depositTxRef,
          depositPaidAt: paidAt,
          depositReceipt: verification.receiptNumber,
          depositGatewayRef: verification.reference,
        });
        res.json({
          verified: true,
          paid: true,
          message: 'Payment verified with Birr Gate.',
          entry: updated,
          verification,
        });
        return;
      }

      if (verification.status === 'failed') {
        const updated = await updateWaitlistEntryDeposit(entry.id, { depositStatus: 'failed' });
        res.json({
          verified: true,
          paid: false,
          message: 'Birr Gate reported payment was cancelled or failed.',
          entry: updated,
          verification,
        });
        return;
      }

      res.json({
        verified: false,
        paid: false,
        message: 'Transaction is still awaiting customer completion on Birr Gate.',
        entry,
        verification,
      });
    } catch (err) {
      console.error('[api/organizer/waitlist verify-deposit] error:', err);
      res.status(502).json({ error: 'Could not contact Birr Gate to verify deposit.', details: String(err) });
    }
  });

  // Protected: Organizer manual deposit override (e.g. paid cash at door or direct Telebirr)
  app.patch('/api/organizer/waitlist/:id/deposit-status', requireOrganizer, async (req: Request, res: Response) => {
    try {
      const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      const targetStatus =
        typeof req.body?.depositStatus === 'string' ? req.body.depositStatus.trim().toLowerCase() : '';
      if (!id || !/^[a-zA-Z0-9-]+$/.test(id)) {
        res.status(400).json({ error: 'Invalid guest identifier.' });
        return;
      }
      if (
        targetStatus !== 'paid' &&
        targetStatus !== 'pending' &&
        targetStatus !== 'unpaid' &&
        targetStatus !== 'failed'
      ) {
        res.status(400).json({
          error: "Invalid deposit status. Must be 'paid', 'pending', 'unpaid', or 'failed'.",
        });
        return;
      }
      const entry = await getWaitlistEntryById(id);
      if (!entry) {
        res.status(404).json({ error: 'Waitlist entry not found.' });
        return;
      }

      const updated = await updateWaitlistEntryDeposit(entry.id, {
        depositStatus: targetStatus as DepositStatus,
        depositAmount: targetStatus === 'paid' ? (entry.depositAmount || DEPOSIT_AMOUNT_ETB) : 0,
        depositPaidAt:
          targetStatus === 'paid' ? (entry.depositPaidAt || new Date().toISOString()) : undefined,
        depositChannel:
          targetStatus === 'paid' ? (entry.depositChannel || 'organizer_manual') : undefined,
      });

      res.json({ entry: updated });
    } catch (err) {
      console.error('[api/organizer/waitlist deposit-status PATCH] error:', err);
      res.status(500).json({ error: 'Failed to update deposit status.' });
    }
  });

  // Protected waitlist entry removal
  app.delete('/api/organizer/waitlist/:id', requireOrganizer, async (req: Request, res: Response) => {
    try {
      const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!id || !/^[a-zA-Z0-9-]+$/.test(id)) {
        res.status(400).json({ error: 'Invalid guest identifier.' });
        return;
      }
      const deleted = await deleteWaitlistEntry(id);
      if (!deleted) {
        res.status(404).json({ error: 'Waitlist entry not found.' });
        return;
      }
      res.json({ deleted: true });
    } catch (err) {
      console.error('[api/organizer/waitlist DELETE] error:', err);
      res.status(500).json({ error: 'Failed to delete waitlist entry.' });
    }
  });

  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexHtmlPath)) {
      throw new Error(
        'Production build missing: dist/index.html not found. Run "npm run build" before starting in production.'
      );
    }
    app.use(
      express.static(distDir, {
        maxAge: '1h',
        index: false,
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtmlPath);
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[server] Nocturne listening on http://0.0.0.0:${PORT}`);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] Received ${signal}, shutting down gracefully...`);
    server.close(() => {
      void closeStore().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});
