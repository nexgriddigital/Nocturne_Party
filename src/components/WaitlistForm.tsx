import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import type { DepositStatus, TicketTier } from '../types/event.ts';
import { apiUrl } from '../utils/api.ts';
import {
  getConfirmationFilename,
  isConfirmationVerified,
  renderConfirmationPassDataUrl,
  type ConfirmationEventMeta,
} from '../utils/confirmationCard.ts';
import { formatCurrency } from '../utils/revenue.ts';
import { PageBackdrop } from './PageBackdrop.tsx';

type BirrGateChannel = 'telebirr' | 'cbebirr' | 'mpesa' | 'card';

interface WaitlistConfirmation {
  id: string;
  name: string;
  tierName: string;
  partySize: number;
  estimatedTotal: number;
  position: number;
  depositAmount: number;
  depositStatus: DepositStatus;
  txRef?: string;
}

interface BirrGateSession {
  mode: 'live' | 'sandbox';
  txRef: string;
  amount: number;
  channel: BirrGateChannel;
  checkoutUrl: string | null;
}

interface WaitlistFormProps {
  tiers: TicketTier[];
  selectedTierId: string;
  onTierChange: (tierId: string) => void;
  onSignupComplete: () => Promise<void>;
  initialDepositTxRef?: string | null;
  eventMeta?: ConfirmationEventMeta;
}

interface FieldErrors {
  name?: string;
  email?: string;
}

const CHANNEL_OPTIONS: { id: BirrGateChannel; label: string; hint: string }[] = [
  { id: 'telebirr', label: 'Telebirr', hint: 'Mobile wallet' },
  { id: 'cbebirr', label: 'CBE Birr', hint: 'Commercial Bank' },
  { id: 'mpesa', label: 'M-Pesa', hint: 'Safaricom ET' },
  { id: 'card', label: 'Bank Card', hint: 'Local / Intl' },
];

export function WaitlistForm({
  tiers,
  selectedTierId,
  onTierChange,
  onSignupComplete,
  initialDepositTxRef,
  eventMeta,
}: WaitlistFormProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [handleOrPhone, setHandleOrPhone] = useState('');
  const [partySize, setPartySize] = useState(2);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [existingDuplicateEntry, setExistingDuplicateEntry] = useState<WaitlistConfirmation | null>(null);

  const [confirmation, setConfirmation] = useState<WaitlistConfirmation | null>(null);
  const [depositSkipped, setDepositSkipped] = useState(false);
  const [channel, setChannel] = useState<BirrGateChannel>('telebirr');
  const [depositPhone, setDepositPhone] = useState('');
  const [gatewaySession, setGatewaySession] = useState<BirrGateSession | null>(null);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [confirmationImageUrl, setConfirmationImageUrl] = useState<string | null>(null);
  const [downloadingImage, setDownloadingImage] = useState(false);

  // Email lookup state
  const [showLookup, setShowLookup] = useState(false);
  const [lookupEmail, setLookupEmail] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const activeTier = tiers.find((t) => t.id === selectedTierId) ?? tiers[0];
  const estimatedTotal = (activeTier?.price ?? 0) * partySize;

  // Restore transaction reference from query params or localStorage
  useEffect(() => {
    let active = true;
    let txToRestore = initialDepositTxRef;
    if (!txToRestore) {
      try {
        txToRestore = localStorage.getItem('nocturne_waitlist_tx');
      } catch {
        // localStorage restricted
      }
    }
    if (!txToRestore) return;

    fetch(apiUrl(`/api/payments/birr-gate/status/${encodeURIComponent(txToRestore)}`))
      .then((res) => (res.ok ? res.json() : null))
      .then((data: WaitlistConfirmation | null) => {
        if (!active || !data) return;
        setConfirmation((prev) => (prev ? prev : data));
        if (data.depositStatus === 'paid') {
          setDepositSkipped(false);
        }
        void onSignupComplete();
      })
      .catch(() => {
        // Ignore stale redirect tx parameter
      });
    return () => {
      active = false;
    };
  }, [initialDepositTxRef, onSignupComplete]);

  // Render the downloadable confirmation image strictly once deposit is confirmed
  useEffect(() => {
    if (!confirmation || !isConfirmationVerified(confirmation)) {
      setConfirmationImageUrl(null);
      return;
    }

    let cancelled = false;
    void renderConfirmationPassDataUrl(confirmation, eventMeta)
      .then((dataUrl) => {
        if (!cancelled) {
          setConfirmationImageUrl(dataUrl);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setConfirmationImageUrl(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [confirmation, eventMeta]);

  // Real-time sequential polling while Birr Gate checkout session is active
  useEffect(() => {
    if (!gatewaySession || !confirmation) return;
    let active = true;
    let timeoutId: number | undefined;

    const pollOnce = async () => {
      if (!active) return;
      if (typeof document !== 'undefined' && document.hidden) {
        timeoutId = window.setTimeout(() => void pollOnce(), 4000);
        return;
      }
      try {
        const res = await fetch(apiUrl('/api/payments/birr-gate/verify'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            waitlistId: confirmation.id,
            txRef: gatewaySession.txRef,
          }),
        });
        const data = await res.json();
        if (!active) return;
        if (res.ok && data.paid) {
          setConfirmation((prev) =>
            prev
              ? {
                  ...prev,
                  depositStatus: 'paid',
                  depositAmount: data.depositAmount ?? 50,
                  txRef: data.txRef || gatewaySession.txRef,
                }
              : prev
          );
          setGatewaySession(null);
          setPaymentError(null);
          try {
            localStorage.setItem('nocturne_waitlist_tx', data.txRef || gatewaySession.txRef);
          } catch {
            // localStorage restricted
          }
          await onSignupComplete();
          return;
        }
      } catch {
        // Ignore background polling network glitches
      }
      if (active) {
        timeoutId = window.setTimeout(() => void pollOnce(), 4000);
      }
    };

    timeoutId = window.setTimeout(() => void pollOnce(), 4000);

    return () => {
      active = false;
      if (timeoutId !== undefined) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [gatewaySession, confirmation, onSignupComplete]);

  function validateFields(): FieldErrors {
    const errors: FieldErrors = {};
    if (name.trim().length < 2) {
      errors.name = 'Enter your full name (at least 2 characters).';
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) {
      errors.email = 'Enter a valid email address (for example, selam@domain.com).';
    }
    return errors;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setServerError(null);
    setExistingDuplicateEntry(null);

    const errors = validateFields();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      const firstInvalidId = errors.name ? 'wl-name' : 'wl-email';
      document.getElementById(firstInvalidId)?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(apiUrl('/api/waitlist'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          handleOrPhone: handleOrPhone.trim(),
          tierId: activeTier?.id ?? selectedTierId,
          partySize,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 409 && data.existingEntry) {
          setExistingDuplicateEntry(data.existingEntry as WaitlistConfirmation);
        }
        setServerError(data.error || 'Could not save your waitlist request.');
        return;
      }

      const nextConf = data as WaitlistConfirmation;
      setConfirmation(nextConf);
      setDepositSkipped(false);
      setGatewaySession(null);
      setPaymentError(null);
      setCopiedSummary(false);
      setExistingDuplicateEntry(null);

      // Save to localStorage for refresh retention
      if (nextConf.txRef) {
        try {
          localStorage.setItem('nocturne_waitlist_tx', nextConf.txRef);
        } catch {
          // localStorage restricted
        }
      }

      // Prefill deposit mobile number if the guest supplied a phone number
      const looksLikePhone = /^[+0-9][0-9\s-]{6,}$/.test(handleOrPhone.trim());
      setDepositPhone(looksLikePhone ? handleOrPhone.trim() : '');

      setFieldErrors({});
      setName('');
      setEmail('');
      setHandleOrPhone('');
      await onSignupComplete();
    } catch {
      setServerError('Network error while submitting. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLookupExisting(e: FormEvent) {
    e.preventDefault();
    setLookupError(null);
    const cleaned = lookupEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned)) {
      setLookupError('Enter a valid email address to look up your registration.');
      return;
    }
    setLookupBusy(true);
    try {
      const res = await fetch(apiUrl('/api/waitlist/lookup'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleaned }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLookupError(data.error || 'No waitlist reservation found for this email.');
        return;
      }
      const conf = data as WaitlistConfirmation;
      setConfirmation(conf);
      setDepositSkipped(false);
      setGatewaySession(null);
      setPaymentError(null);
      setExistingDuplicateEntry(null);
      if (conf.txRef) {
        try {
          localStorage.setItem('nocturne_waitlist_tx', conf.txRef);
        } catch {
          // localStorage restricted
        }
      }
      setShowLookup(false);
      setLookupEmail('');
      await onSignupComplete();
    } catch {
      setLookupError('Network error while looking up registration.');
    } finally {
      setLookupBusy(false);
    }
  }

  async function handleInitiateBirrGate() {
    if (!confirmation) return;
    setPaymentBusy(true);
    setPaymentError(null);
    try {
      const res = await fetch(apiUrl('/api/payments/birr-gate/initiate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          waitlistId: confirmation.id,
          channel,
          phoneNumber: depositPhone.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPaymentError(data.error || 'Could not connect to Birr Gate.');
        return;
      }

      if (data.depositStatus === 'paid') {
        setConfirmation((prev) =>
          prev ? { ...prev, depositStatus: 'paid', txRef: data.txRef } : prev
        );
        setGatewaySession(null);
        try {
          localStorage.setItem('nocturne_waitlist_tx', data.txRef);
        } catch {
          // localStorage restricted
        }
        await onSignupComplete();
        return;
      }

      setGatewaySession({
        mode: data.mode,
        txRef: data.txRef,
        amount: data.amount ?? 50,
        channel,
        checkoutUrl: data.checkoutUrl ?? null,
      });
      setConfirmation((prev) =>
        prev ? { ...prev, depositStatus: 'pending', txRef: data.txRef } : prev
      );
      try {
        localStorage.setItem('nocturne_waitlist_tx', data.txRef);
      } catch {
        // localStorage restricted
      }
    } catch {
      setPaymentError('Network error connecting to Birr Gate. Please try again.');
    } finally {
      setPaymentBusy(false);
    }
  }

  async function handleVerifyBirrGate() {
    if (!confirmation || !gatewaySession) return;
    setPaymentBusy(true);
    setPaymentError(null);
    try {
      const res = await fetch(apiUrl('/api/payments/birr-gate/verify'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          waitlistId: confirmation.id,
          txRef: gatewaySession.txRef,
        }),
      });
      const data = await res.json();
      if (res.ok && data.paid) {
        setConfirmation((prev) =>
          prev
            ? {
                ...prev,
                depositStatus: 'paid',
                depositAmount: data.depositAmount ?? 50,
                txRef: data.txRef,
              }
            : prev
        );
        setGatewaySession(null);
        await onSignupComplete();
        return;
      }
      setPaymentError(
        data.error ||
          data.message ||
          'Payment is still awaiting confirmation from Birr Gate.'
      );
    } catch {
      setPaymentError('Network error verifying Birr Gate payment.');
    } finally {
      setPaymentBusy(false);
    }
  }

  async function handleCopySummary() {
    if (!confirmation || !isConfirmationVerified(confirmation)) return;
    const summary = `Nocturne Waitlist #${confirmation.position} · ${confirmation.name} · ${confirmation.tierName} (${confirmation.partySize} guests, est. ${formatCurrency(confirmation.estimatedTotal)} · 50 ETB deposit paid ${confirmation.txRef ?? 'Birr Gate'})`;
    try {
      await navigator.clipboard.writeText(summary);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  }

  async function handleDownloadConfirmation() {
    if (!confirmation || !isConfirmationVerified(confirmation)) return;
    setDownloadingImage(true);
    try {
      const dataUrl =
        confirmationImageUrl ||
        (await renderConfirmationPassDataUrl(confirmation, eventMeta));
      if (!dataUrl) return;
      if (!confirmationImageUrl) {
        setConfirmationImageUrl(dataUrl);
      }

      const filename = getConfirmationFilename(confirmation);
      let downloadHref = dataUrl;
      let objectUrlToRevoke: string | null = null;
      try {
        const res = await fetch(dataUrl);
        const blob = await res.blob();
        objectUrlToRevoke = URL.createObjectURL(blob);
        downloadHref = objectUrlToRevoke;
      } catch {
        // Fall back to direct data URL if blob conversion fails
      }

      const link = document.createElement('a');
      link.href = downloadHref;
      link.download = filename;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      if (objectUrlToRevoke) {
        window.setTimeout(() => URL.revokeObjectURL(objectUrlToRevoke!), 1500);
      }
    } finally {
      setDownloadingImage(false);
    }
  }

  function handleResetForm() {
    setConfirmation(null);
    setConfirmationImageUrl(null);
    setDepositSkipped(false);
    setGatewaySession(null);
    setPaymentError(null);
    setDepositPhone('');
  }

  const isDepositPaid = confirmation?.depositStatus === 'paid';
  const showFinalConfirmation = Boolean(confirmation && (isDepositPaid || depositSkipped));

  return (
    <section
      id="waitlist"
      aria-labelledby="waitlist-heading"
      className="relative overflow-hidden border-b border-white/10"
    >
      <PageBackdrop variant="stage" scrimClassName="bg-[#09090B]/76" />
      <div className="relative z-10 mx-auto max-w-6xl px-4 py-11 sm:px-6 sm:py-14 lg:py-20">
        <div className="grid grid-cols-1 gap-8 sm:gap-10 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-5">
            <p className="text-xs font-medium text-[var(--accent-primary)]">
              Guestlist Registration
            </p>
            <h2
              id="waitlist-heading"
              className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)] text-balance sm:text-3xl"
            >
              Join the waitlist.
            </h2>
            <p className="text-sm leading-relaxed text-[var(--text-muted)]">
              Pick a tier, leave your details, and confirm with a 50 ETB Birr Gate deposit
              (credited toward your pass).
            </p>

            {!confirmation && (
              <div className="space-y-2.5 pt-1" role="group" aria-label="Ticket tiers">
                {tiers.map((tier) => {
                  const selected = (activeTier?.id ?? selectedTierId) === tier.id;
                  return (
                    <button
                      key={tier.id}
                      type="button"
                      onClick={() => onTierChange(tier.id)}
                      aria-pressed={selected}
                      className={`w-full rounded-lg border p-3.5 text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] ${
                        selected
                          ? 'border-[#F59E0B] bg-[#F59E0B]/10'
                          : 'border-white/15 bg-[#121215]/80 hover:border-white/30'
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="font-display text-sm font-semibold text-[#F4F4F0]">
                          {tier.name}
                        </span>
                        <span className="font-mono text-sm font-semibold text-[#F59E0B] tabular-nums whitespace-nowrap">
                          {formatCurrency(tier.price)}
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[#A1A1AA]">
                        {tier.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="border-t border-white/10 pt-4 text-sm text-[var(--text-secondary)] sm:pt-5">
              <div className="flex items-center justify-between gap-3 py-2">
                <span className="text-[var(--text-muted)]">Selected tier</span>
                <span className="text-right font-medium text-[var(--text-primary)]">
                  {confirmation?.tierName ?? activeTier?.name ?? 'Standard'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-white/10 py-2">
                <span className="text-[var(--text-muted)]">Estimated pass total</span>
                <span className="text-right font-mono font-semibold text-[var(--text-primary)] tabular-nums">
                  {formatCurrency(confirmation?.estimatedTotal ?? estimatedTotal)} (
                  {confirmation?.partySize ?? partySize}{' '}
                  {(confirmation?.partySize ?? partySize) === 1 ? 'guest' : 'guests'})
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-white/10 py-2">
                <span className="text-[var(--text-muted)]">Commitment deposit</span>
                <span className="text-right font-mono font-semibold text-[var(--accent-primary)] tabular-nums">
                  50 ETB via Birr Gate
                </span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7">
            {confirmation && !showFinalConfirmation ? (
              <div
                data-testid="birr-gate-deposit-step"
                role="region"
                aria-live="polite"
                className="rounded-lg border border-[#F59E0B]/50 bg-[#121215]/92 p-5 backdrop-blur-md sm:p-8"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-[#F59E0B]/40 bg-[#F59E0B]/10">
                      <Wallet
                        className="h-5 w-5 text-[var(--accent-primary)]"
                        aria-hidden="true"
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[var(--accent-primary)]">
                        Birr Gate · 50 ETB Commitment Deposit
                      </p>
                      <h3 className="font-display text-lg font-bold text-[var(--text-primary)] sm:text-xl">
                        Show us you&apos;re serious
                      </h3>
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-base font-semibold text-[var(--accent-primary)] tabular-nums whitespace-nowrap sm:text-lg">
                    50 ETB
                  </span>
                </div>

                <p className="mt-4 text-sm leading-relaxed text-[var(--text-secondary)]">
                  Thanks,{' '}
                  <span className="font-semibold text-[var(--text-primary)]">
                    {confirmation.name}
                  </span>{' '}
                  — your request is logged at position{' '}
                  <span className="font-mono font-semibold text-[var(--accent-primary)] tabular-nums">
                    #{confirmation.position}
                  </span>
                  . Pay a <span className="font-semibold text-[var(--text-primary)]">50 ETB</span>{' '}
                  deposit through <span className="font-semibold text-[var(--text-primary)]">Birr Gate</span>{' '}
                  so we know you&apos;re locked in. It counts toward your pass total.
                </p>

                <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-b border-white/10 py-4 sm:grid-cols-3">
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">Tier &amp; Crew</dt>
                    <dd className="mt-1 text-sm font-medium text-[var(--text-primary)]">
                      {confirmation.tierName} · {confirmation.partySize}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[var(--text-muted)]">Deposit Due Now</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold text-[var(--accent-primary)] tabular-nums">
                      50 ETB
                    </dd>
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <dt className="text-xs text-[var(--text-muted)]">Remaining at Invite</dt>
                    <dd className="mt-1 font-mono text-sm font-medium text-[var(--text-primary)] tabular-nums">
                      {formatCurrency(Math.max(0, confirmation.estimatedTotal - 50))}
                    </dd>
                  </div>
                </dl>

                {paymentError && (
                  <div
                    role="alert"
                    className="mt-5 rounded-md border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200"
                  >
                    {paymentError}
                  </div>
                )}

                {!gatewaySession ? (
                  <div className="mt-5 space-y-5">
                    <div>
                      <p className="text-xs font-medium text-[var(--text-secondary)]">
                        Choose Birr Gate Payment Method
                      </p>
                      <div className="mt-2 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                        {CHANNEL_OPTIONS.map((opt) => {
                          const active = channel === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setChannel(opt.id)}
                              aria-pressed={active}
                              className={`min-h-[50px] rounded-md border px-3 py-2 text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)] ${
                                active
                                  ? 'border-[#F59E0B] bg-[#F59E0B]/12 text-[#F4F4F0]'
                                  : 'border-white/15 bg-[var(--bg-canvas)] text-[#D4D4D8] hover:border-white/30'
                              }`}
                            >
                              <div className="text-xs font-semibold">{opt.label}</div>
                              <div className="text-[11px] text-[#A1A1AA]">{opt.hint}</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="bg-phone"
                        className="block text-xs font-medium text-[var(--text-secondary)]"
                      >
                        Mobile Number for Birr Gate (optional)
                      </label>
                      <input
                        id="bg-phone"
                        type="tel"
                        value={depositPhone}
                        onChange={(e) => setDepositPhone(e.target.value)}
                        placeholder="+251 91 234 5678"
                        className="mt-1.5 min-h-[44px] w-full rounded-md border border-white/15 bg-[var(--bg-canvas)] px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder-[#71717A] focus:border-[var(--accent-primary)] focus:outline-none"
                      />
                    </div>

                    <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
                      <button
                        type="button"
                        onClick={() => setDepositSkipped(true)}
                        className="min-h-[44px] text-center text-xs text-[#A1A1AA] underline decoration-white/25 underline-offset-4 hover:text-[#F4F4F0] sm:text-left cursor-pointer"
                      >
                        Skip for now (stay unverified)
                      </button>

                      <button
                        type="button"
                        disabled={paymentBusy}
                        onClick={handleInitiateBirrGate}
                        className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-md bg-[var(--accent-primary)] px-6 py-2.5 text-sm font-semibold text-[#09090B] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)] sm:min-h-[44px] sm:w-auto whitespace-nowrap cursor-pointer"
                      >
                        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                        <span>
                          {paymentBusy
                            ? 'Connecting to Birr Gate...'
                            : 'Pay 50 ETB with Birr Gate'}
                        </span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    data-testid="birr-gate-checkout-panel"
                    className="mt-5 space-y-4 rounded-md border border-white/15 bg-[var(--bg-canvas)] p-4 sm:p-5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[var(--accent-primary)]">
                          Birr Gate Checkout Session
                        </p>
                        <p className="mt-0.5 break-all font-mono text-xs text-[#A1A1AA]">
                          Ref: {gatewaySession.txRef} ·{' '}
                          {CHANNEL_OPTIONS.find((c) => c.id === gatewaySession.channel)?.label}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-base font-semibold text-[#F4F4F0] tabular-nums whitespace-nowrap">
                        50 ETB
                      </span>
                    </div>

                    {gatewaySession.mode === 'live' && gatewaySession.checkoutUrl ? (
                      <div className="space-y-3">
                        <div className="flex items-center gap-2.5 rounded bg-amber-500/10 border border-amber-500/30 px-3 py-2.5 text-xs leading-relaxed text-amber-300">
                          <span className="relative flex h-2 w-2 shrink-0">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                            <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
                          </span>
                          <span>Listening for your Birr Gate / Telebirr confirmation. This page will update automatically once received.</span>
                        </div>
                        <p className="text-xs leading-relaxed text-[#D4D4D8]">
                          Your Birr Gate payment session is ready. Pay 50 ETB via Telebirr
                          (*127# or Telebirr App) on Birr Gate and submit your Telebirr Ref
                          Number.
                        </p>
                        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
                          <a
                            href={gatewaySession.checkoutUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-md bg-[var(--accent-primary)] px-5 py-2.5 text-sm font-semibold text-[#09090B] hover:bg-[var(--accent-hover)] sm:min-h-[44px] sm:w-auto"
                          >
                            <span>Open Birr Gate Checkout</span>
                            <ExternalLink className="h-4 w-4" aria-hidden="true" />
                          </a>
                          <button
                            type="button"
                            disabled={paymentBusy}
                            onClick={handleVerifyBirrGate}
                            className="min-h-[46px] w-full rounded-md border border-white/20 bg-white/5 px-4 py-2 text-sm font-medium text-[#F4F4F0] hover:bg-white/10 disabled:opacity-60 sm:min-h-[44px] sm:w-auto cursor-pointer"
                          >
                            {paymentBusy ? 'Verifying...' : "I've Paid — Check Now"}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <p className="text-xs leading-relaxed text-[#D4D4D8]">
                          {gatewaySession.mode === 'live'
                            ? 'Confirm your 50 ETB Birr Gate prompt on your phone, then click verify below.'
                            : 'Birr Gate deposit request initialized. Authorize the 50 ETB payment below to mark this registration as verified.'}
                        </p>
                        <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
                          <button
                            type="button"
                            onClick={() => setGatewaySession(null)}
                            className="min-h-[44px] w-full rounded-md border border-white/15 px-4 py-2 text-xs font-medium text-[#D4D4D8] hover:bg-white/5 sm:w-auto cursor-pointer"
                          >
                            Change Method
                          </button>
                          <button
                            type="button"
                            disabled={paymentBusy}
                            onClick={handleVerifyBirrGate}
                            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-md bg-[#22C55E] px-5 py-2.5 text-sm font-semibold text-[#09090B] hover:bg-[#4ADE80] disabled:opacity-60 sm:min-h-[44px] sm:w-auto cursor-pointer"
                          >
                            <Check className="h-4 w-4" aria-hidden="true" />
                            <span>
                              {paymentBusy
                                ? 'Verifying...'
                                : gatewaySession.mode === 'live'
                                  ? 'Verify Birr Gate Payment'
                                  : 'Authorize 50 ETB Deposit'}
                            </span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : confirmation && showFinalConfirmation ? (
              <div
                data-testid="waitlist-confirmation"
                role="status"
                aria-live="polite"
                className="rounded-lg border border-[#F59E0B]/50 bg-[#121215]/90 p-5 backdrop-blur-md sm:p-8"
              >
                {isDepositPaid ? (
                  <>
                    <div className="flex items-center gap-3">
                      <CheckCircle2
                        className="h-6 w-6 shrink-0 text-[#22C55E]"
                        aria-hidden="true"
                      />
                      <div>
                        <h3 className="font-display text-lg font-bold text-[var(--text-primary)] sm:text-xl">
                          You are verified on the waitlist
                        </h3>
                        <p className="text-xs text-[var(--text-muted)]">
                          Download or save your confirmation image below.
                        </p>
                      </div>
                    </div>

                    {confirmationImageUrl ? (
                      <div className="mt-5 overflow-hidden rounded-lg border border-white/10 bg-[#09090B]">
                        <img
                          src={confirmationImageUrl}
                          alt={`Verified waitlist confirmation image for ${confirmation.name}, position #${confirmation.position}, tier ${confirmation.tierName}`}
                          className="block h-auto w-full select-none"
                        />
                      </div>
                    ) : (
                      <div className="mt-5 rounded-lg border border-white/10 bg-[#09090B]/70 p-6 text-center text-xs text-[var(--text-muted)]">
                        Preparing your downloadable confirmation image...
                      </div>
                    )}

                    <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
                      <button
                        type="button"
                        disabled={downloadingImage}
                        onClick={handleDownloadConfirmation}
                        data-testid="download-confirmation-image"
                        className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-md bg-[var(--accent-primary)] px-5 py-2 text-sm font-semibold text-[#09090B] transition-colors duration-150 hover:bg-[var(--accent-hover)] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)] sm:min-h-[44px] sm:w-auto cursor-pointer whitespace-nowrap"
                      >
                        <Download className="h-4 w-4" aria-hidden="true" />
                        <span>
                          {downloadingImage ? 'Preparing Image...' : 'Download Confirmation'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={handleCopySummary}
                        className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-md border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors duration-150 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)] sm:min-h-[44px] sm:w-auto cursor-pointer whitespace-nowrap"
                      >
                        {copiedSummary ? (
                          <>
                            <Check className="h-4 w-4" aria-hidden="true" />
                            <span>Summary Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-4 w-4" aria-hidden="true" />
                            <span>Copy Details</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={handleResetForm}
                        className="min-h-[46px] w-full rounded-md border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors duration-150 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)] sm:min-h-[44px] sm:w-auto cursor-pointer whitespace-nowrap"
                      >
                        Register Another Guest
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex items-center gap-3">
                      <CheckCircle2
                        className="h-6 w-6 shrink-0 text-[var(--accent-primary)]"
                        aria-hidden="true"
                      />
                      <h3 className="font-display text-lg font-bold text-[var(--text-primary)] sm:text-xl">
                        You are on the waitlist (Deposit pending)
                      </h3>
                    </div>
                    <p className="mt-3 break-words text-sm text-[var(--text-secondary)]">
                      Thanks,{' '}
                      <span className="font-semibold text-[var(--text-primary)]">
                        {confirmation.name}
                      </span>
                      . Your request is logged at position{' '}
                      <span className="font-mono font-semibold text-[var(--accent-primary)] tabular-nums">
                        #{confirmation.position}
                      </span>
                      . Complete your 50 ETB Birr Gate deposit to confirm your spot and unlock your
                      downloadable confirmation image.
                    </p>

                    <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-b border-white/10 py-4 sm:mt-6 sm:grid-cols-3">
                      <div>
                        <dt className="text-xs text-[var(--text-muted)]">Requested Tier</dt>
                        <dd className="mt-1 text-sm font-medium text-[var(--text-primary)]">
                          {confirmation.tierName} ({confirmation.partySize})
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs text-[var(--text-muted)]">Birr Gate Deposit</dt>
                        <dd className="mt-1 font-mono text-sm font-semibold text-[var(--accent-primary)] tabular-nums">
                          50 ETB Unpaid
                        </dd>
                      </div>
                      <div className="col-span-2 sm:col-span-1">
                        <dt className="text-xs text-[var(--text-muted)]">Est. Ticket Total</dt>
                        <dd className="mt-1 font-mono text-sm font-semibold text-[var(--accent-primary)] tabular-nums">
                          {formatCurrency(confirmation.estimatedTotal)}
                        </dd>
                      </div>
                    </dl>

                    <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
                      <button
                        type="button"
                        onClick={() => setDepositSkipped(false)}
                        className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-md bg-[var(--accent-primary)] px-4 py-2 text-sm font-semibold text-[#09090B] transition-colors duration-150 hover:bg-[var(--accent-hover)] sm:min-h-[44px] sm:w-auto cursor-pointer whitespace-nowrap"
                      >
                        Pay 50 ETB Deposit
                      </button>

                      <button
                        type="button"
                        onClick={handleResetForm}
                        className="min-h-[46px] w-full rounded-md border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors duration-150 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)] sm:min-h-[44px] sm:w-auto cursor-pointer whitespace-nowrap"
                      >
                        Register Another Guest
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <form
                onSubmit={handleSubmit}
                noValidate
                className="rounded-lg border border-white/15 bg-[#121215]/90 p-5 backdrop-blur-md sm:p-8"
              >
                {serverError && (
                  <div
                    role="alert"
                    className="mb-5 rounded-md border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200"
                  >
                    <p>{serverError}</p>
                    {existingDuplicateEntry && (
                      <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-red-500/20 pt-3">
                        <span className="text-xs text-[#F4F4F0]">
                          Found existing reservation (#{existingDuplicateEntry.position} · {existingDuplicateEntry.tierName})
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmation(existingDuplicateEntry);
                            setServerError(null);
                            setExistingDuplicateEntry(null);
                          }}
                          className="rounded bg-[#F59E0B] px-3 py-1.5 text-xs font-semibold text-[#09090B] hover:bg-[#FBBF24] cursor-pointer"
                        >
                          View Your Spot &amp; Deposit
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="wl-name"
                      className="block text-xs font-medium text-[var(--text-secondary)]"
                    >
                      Full Name <span className="text-[var(--accent-primary)]">*</span>
                    </label>
                    <input
                      id="wl-name"
                      type="text"
                      required
                      aria-invalid={Boolean(fieldErrors.name)}
                      aria-describedby={fieldErrors.name ? 'wl-name-error' : undefined}
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value);
                        if (fieldErrors.name) {
                          setFieldErrors((prev) => ({ ...prev, name: undefined }));
                        }
                      }}
                      placeholder="Selamawit Bekele"
                      className={`mt-1.5 min-h-[44px] w-full rounded-md border bg-[var(--bg-canvas)] px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder-[#71717A] transition-colors focus:outline-none ${
                        fieldErrors.name
                          ? 'border-red-500 focus:border-red-400'
                          : 'border-white/15 focus:border-[var(--accent-primary)]'
                      }`}
                    />
                    {fieldErrors.name && (
                      <p id="wl-name-error" role="alert" className="mt-1.5 text-xs text-red-300">
                        {fieldErrors.name}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="wl-email"
                      className="block text-xs font-medium text-[var(--text-secondary)]"
                    >
                      Email Address <span className="text-[var(--accent-primary)]">*</span>
                    </label>
                    <input
                      id="wl-email"
                      type="email"
                      required
                      aria-invalid={Boolean(fieldErrors.email)}
                      aria-describedby={fieldErrors.email ? 'wl-email-error' : 'wl-email-help'}
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (fieldErrors.email) {
                          setFieldErrors((prev) => ({ ...prev, email: undefined }));
                        }
                      }}
                      placeholder="selam@example.com"
                      className={`mt-1.5 min-h-[44px] w-full rounded-md border bg-[var(--bg-canvas)] px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder-[#71717A] transition-colors focus:outline-none ${
                        fieldErrors.email
                          ? 'border-red-500 focus:border-red-400'
                          : 'border-white/15 focus:border-[var(--accent-primary)]'
                      }`}
                    />
                    {fieldErrors.email ? (
                      <p id="wl-email-error" role="alert" className="mt-1.5 text-xs text-red-300">
                        {fieldErrors.email}
                      </p>
                    ) : (
                      <p id="wl-email-help" className="mt-1.5 text-xs text-[var(--text-muted)]">
                        Used only to send your invite link and venue pin.
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="wl-contact"
                      className="block text-xs font-medium text-[var(--text-secondary)]"
                    >
                      Phone or Instagram (optional)
                    </label>
                    <input
                      id="wl-contact"
                      type="text"
                      value={handleOrPhone}
                      onChange={(e) => setHandleOrPhone(e.target.value)}
                      placeholder="+251 91 234 5678 or @selam.b"
                      className="mt-1.5 min-h-[44px] w-full rounded-md border border-white/15 bg-[var(--bg-canvas)] px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder-[#71717A] focus:border-[var(--accent-primary)] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="wl-size"
                      className="block text-xs font-medium text-[var(--text-secondary)]"
                    >
                      Party Size
                    </label>
                    <select
                      id="wl-size"
                      value={partySize}
                      onChange={(e) => setPartySize(Number(e.target.value))}
                      className="mt-1.5 min-h-[44px] w-full rounded-md border border-white/15 bg-[var(--bg-canvas)] px-3.5 py-2 text-sm text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
                    >
                      {[1, 2, 3, 4, 5, 6].map((n) => (
                        <option key={n} value={n}>
                          {n} {n === 1 ? 'Guest' : 'Guests'}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs text-[var(--text-muted)]">
                    Next step: <span className="text-[var(--accent-primary)]">50 ETB Birr Gate deposit</span>{' '}
                    (est. pass total{' '}
                    <span className="font-mono font-semibold text-[var(--text-primary)] tabular-nums">
                      {formatCurrency(estimatedTotal)}
                    </span>
                    )
                  </p>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[48px] w-full rounded-md bg-[var(--accent-primary)] px-6 py-2.5 text-sm font-semibold text-[#09090B] transition-colors duration-150 hover:bg-[var(--accent-hover)] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)] sm:min-h-[44px] sm:w-auto whitespace-nowrap cursor-pointer"
                  >
                    {submitting ? 'Submitting...' : 'Continue to 50 ETB Deposit'}
                  </button>
                </div>
              </form>
            )}

            {/* Simple email lookup for existing guests */}
            <div className="mt-4 rounded-lg border border-white/10 bg-[#121215]/80 p-4">
              <button
                type="button"
                onClick={() => setShowLookup((prev) => !prev)}
                className="inline-flex min-h-[44px] items-center text-left text-xs text-[#A1A1AA] hover:text-[#F4F4F0] underline decoration-white/20 underline-offset-4 sm:min-h-[32px] cursor-pointer"
              >
                {showLookup ? 'Close lookup' : 'Already registered? Check your spot or deposit status'}
              </button>

              {showLookup && (
                <form onSubmit={handleLookupExisting} className="mt-3 border-t border-white/10 pt-3 space-y-2.5">
                  <p className="text-xs text-[#D4D4D8]">
                    Enter the email you registered with to check your waitlist position and 50 ETB deposit status.
                  </p>
                  {lookupError && (
                    <p role="alert" className="text-xs text-red-300">
                      {lookupError}
                    </p>
                  )}
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      type="email"
                      value={lookupEmail}
                      onChange={(e) => setLookupEmail(e.target.value)}
                      placeholder="selam@example.com"
                      className="min-h-[44px] flex-1 rounded border border-white/15 bg-[var(--bg-canvas)] px-3 text-sm text-[#F4F4F0] placeholder-[#71717A] focus:border-[#F59E0B] focus:outline-none sm:min-h-[40px] sm:text-xs"
                    />
                    <button
                      type="submit"
                      disabled={lookupBusy}
                      className="min-h-[44px] rounded bg-[#F59E0B] px-4 text-xs font-semibold text-[#09090B] hover:bg-[#FBBF24] disabled:opacity-60 sm:min-h-[40px] cursor-pointer"
                    >
                      {lookupBusy ? 'Checking...' : 'Check Status'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
