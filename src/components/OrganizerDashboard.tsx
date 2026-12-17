import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  DepositStatus,
  EventConfig,
  ExpenseItem,
  WaitlistEntry,
  WaitlistStatus,
} from '../types/event.ts';
import { apiUrl } from '../utils/api.ts';
import {
  buildWaitlistCsv,
  calculateRevenueProjection,
  formatCurrency,
} from '../utils/revenue.ts';
import { RevenueBreakdownChart } from './RevenueBreakdownChart.tsx';
import { PageBackdrop } from './PageBackdrop.tsx';

interface StorageInfo {
  mode: 'mongodb' | 'local-preview';
  databaseName: string;
  connectionError?: string;
}

interface BirrGateInfo {
  configured: boolean;
  webhookSecretConfigured: boolean;
}

export type OrganizerTab = 'revenue' | 'guests' | 'settings';

interface OrganizerDashboardProps {
  token: string;
  activeTab: OrganizerTab;
  onTabChange: (tab: OrganizerTab) => void;
  onSessionExpired: () => void;
  onEventUpdated: () => Promise<void>;
}

type StatusFilter = 'all' | WaitlistStatus;
export type DepositFilter = 'all' | 'paid' | 'pending' | 'unpaid';

export function OrganizerDashboard({
  token,
  activeTab,
  onTabChange,
  onSessionExpired,
  onEventUpdated,
}: OrganizerDashboardProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [config, setConfig] = useState<EventConfig | null>(null);
  const [entries, setEntries] = useState<WaitlistEntry[]>([]);
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [birrGate, setBirrGate] = useState<BirrGateInfo | null>(null);

  // What-if simulator overrides (synced from config initially)
  const [conversionRatePct, setConversionRatePct] = useState(80);
  const [avgBarSpendPerGuest, setAvgBarSpendPerGuest] = useState(1200);
  const [contingencyPct, setContingencyPct] = useState(10);

  // New expense form state
  const [newExpCategory, setNewExpCategory] = useState('Production');
  const [newExpLabel, setNewExpLabel] = useState('');
  const [newExpAmount, setNewExpAmount] = useState('');

  // Guestlist filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [depositFilter, setDepositFilter] = useState<DepositFilter>('all');
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [copiedTx, setCopiedTx] = useState<string | null>(null);

  const fetchDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(apiUrl('/api/organizer/dashboard'), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onSessionExpired();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to load organizer dashboard.');
        return;
      }
      const loadedConfig = data.config as EventConfig;
      setConfig(loadedConfig);
      setEntries(data.entries as WaitlistEntry[]);
      setStorage(data.storage as StorageInfo);
      setBirrGate((data.birrGate as BirrGateInfo) ?? null);
      setConversionRatePct(loadedConfig.conversionRatePct);
      setAvgBarSpendPerGuest(loadedConfig.avgBarSpendPerGuest);
      setContingencyPct(loadedConfig.contingencyPct);
    } catch {
      setError('Network error loading dashboard.');
    } finally {
      setLoading(false);
    }
  }, [token, onSessionExpired]);

  useEffect(() => {
    void fetchDashboard();
  }, [fetchDashboard]);

  const projection = useMemo(() => {
    if (!config) return null;
    return calculateRevenueProjection(config, entries, {
      conversionRatePct,
      avgBarSpendPerGuest,
      contingencyPct,
    });
  }, [config, entries, conversionRatePct, avgBarSpendPerGuest, contingencyPct]);

  const depositStats = useMemo(() => {
    const paid = entries.filter((e) => e.depositStatus === 'paid');
    const pending = entries.filter((e) => e.depositStatus === 'pending');
    const unpaid = entries.filter((e) => !e.depositStatus || e.depositStatus === 'unpaid');
    const totalCollectedEtb = paid.reduce(
      (sum, e) => sum + (Number.isFinite(e.depositAmount) ? Number(e.depositAmount) : 50),
      0
    );
    return {
      paidCount: paid.length,
      pendingCount: pending.length,
      unpaidCount: unpaid.length,
      totalCollectedEtb,
      totalCount: entries.length,
    };
  }, [entries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      if (statusFilter !== 'all' && entry.status !== statusFilter) return false;
      const depStatus = entry.depositStatus ?? 'unpaid';
      if (depositFilter !== 'all' && depStatus !== depositFilter) return false;
      if (!q) return true;
      return (
        entry.name.toLowerCase().includes(q) ||
        entry.email.toLowerCase().includes(q) ||
        (entry.depositTxRef && entry.depositTxRef.toLowerCase().includes(q)) ||
        (entry.depositReceipt && entry.depositReceipt.toLowerCase().includes(q)) ||
        entry.note.toLowerCase().includes(q) ||
        entry.referralSource.toLowerCase().includes(q)
      );
    });
  }, [entries, searchQuery, statusFilter, depositFilter]);

  async function persistConfig(nextConfig: EventConfig, feedbackMsg: string) {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(apiUrl('/api/organizer/config'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(nextConfig),
      });
      if (res.status === 401) {
        onSessionExpired();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not save event configuration.');
        return;
      }
      setConfig(data.config as EventConfig);
      setNotice(feedbackMsg);
      await onEventUpdated();
    } catch {
      setError('Network error while saving changes.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveScenarioDefaults() {
    if (!config) return;
    await persistConfig(
      {
        ...config,
        conversionRatePct,
        avgBarSpendPerGuest,
        contingencyPct,
      },
      'Scenario defaults saved.'
    );
  }

  async function handleAddExpense(e: FormEvent) {
    e.preventDefault();
    if (!config) return;
    const label = newExpLabel.trim();
    const amount = Number(newExpAmount);
    if (!label || !Number.isFinite(amount) || amount < 0) {
      setError('Enter an expense description and a valid non-negative amount.');
      return;
    }
    const newItem: ExpenseItem = {
      id: `exp-${Date.now().toString(36)}`,
      category: newExpCategory,
      label,
      amount: Math.round(amount),
    };
    const nextConfig: EventConfig = {
      ...config,
      expenses: [...config.expenses, newItem],
    };
    setNewExpLabel('');
    setNewExpAmount('');
    await persistConfig(nextConfig, `Added expense "${label}".`);
  }

  async function handleRemoveExpense(expenseId: string) {
    if (!config) return;
    const nextConfig: EventConfig = {
      ...config,
      expenses: config.expenses.filter((item) => item.id !== expenseId),
    };
    await persistConfig(nextConfig, 'Removed expense item.');
  }

  async function handleUpdateGuestStatus(id: string, status: WaitlistStatus) {
    setError(null);
    try {
      const res = await fetch(apiUrl(`/api/organizer/waitlist/${encodeURIComponent(id)}`), {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status }),
      });
      if (res.status === 401) {
        onSessionExpired();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to update guest status.');
        return;
      }
      setEntries((prev) =>
        prev.map((item) => (item.id === id ? (data.entry as WaitlistEntry) : item))
      );
      await onEventUpdated();
    } catch {
      setError('Network error updating guest status.');
    }
  }

  async function handleDeleteGuest(id: string) {
    setError(null);
    try {
      const res = await fetch(apiUrl(`/api/organizer/waitlist/${encodeURIComponent(id)}`), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onSessionExpired();
        return;
      }
      if (!res.ok) {
        const data = await res.json();
        setError(data.error || 'Failed to remove guest.');
        return;
      }
      setEntries((prev) => prev.filter((item) => item.id !== id));
      await onEventUpdated();
    } catch {
      setError('Network error removing guest.');
    }
  }

  async function handleVerifyGuestDeposit(id: string, guestName: string) {
    setError(null);
    setNotice(null);
    setVerifyingId(id);
    try {
      const res = await fetch(apiUrl(`/api/organizer/waitlist/${encodeURIComponent(id)}/verify-deposit`), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onSessionExpired();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to verify deposit with Birr Gate.');
        return;
      }
      if (data.entry) {
        setEntries((prev) =>
          prev.map((item) => (item.id === id ? (data.entry as WaitlistEntry) : item))
        );
      }
      if (data.paid) {
        setNotice(`Deposit for ${guestName} verified as PAID (50 ETB) with Birr Gate!`);
      } else {
        setError(data.message || 'Payment is still awaiting confirmation on Birr Gate.');
      }
      await onEventUpdated();
    } catch {
      setError('Network error verifying Birr Gate deposit.');
    } finally {
      setVerifyingId(null);
    }
  }

  async function handleToggleDepositStatus(
    id: string,
    nextStatus: 'paid' | 'unpaid',
    guestName: string
  ) {
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      const res = await fetch(apiUrl(`/api/organizer/waitlist/${encodeURIComponent(id)}/deposit-status`), {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ depositStatus: nextStatus }),
      });
      if (res.status === 401) {
        onSessionExpired();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to update deposit status.');
        return;
      }
      if (data.entry) {
        setEntries((prev) =>
          prev.map((item) => (item.id === id ? (data.entry as WaitlistEntry) : item))
        );
      }
      setNotice(`Updated ${guestName} deposit status to ${nextStatus.toUpperCase()}.`);
      await onEventUpdated();
    } catch {
      setError('Network error updating deposit status.');
    } finally {
      setSaving(false);
    }
  }

  function handleExportCsv() {
    if (!config) return;
    const csv = buildWaitlistCsv(filteredEntries, config.tiers);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${config.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-waitlist.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function handleRetryMongo() {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(apiUrl('/api/organizer/reconnect-db'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onSessionExpired();
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not retry MongoDB connection.');
        return;
      }
      setStorage(data.storage as StorageInfo);
      setConfig(data.config as EventConfig);
      setEntries(data.entries as WaitlistEntry[]);
      if (data.storage?.mode === 'mongodb') {
        setNotice(`Connected to MongoDB (${data.storage.databaseName}).`);
      } else {
        setError(
          data.storage?.connectionError ||
            'MongoDB URI is not configured or unreachable yet.'
        );
      }
      await onEventUpdated();
    } catch {
      setError('Network error retrying MongoDB connection.');
    } finally {
      setSaving(false);
    }
  }

  if (loading || !config || !projection) {
    return (
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12" aria-busy="true">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-24 animate-pulse rounded-lg border border-white/10 bg-[#121215] sm:h-28"
            />
          ))}
        </div>
      </main>
    );
  }

  const isProfitable = projection.projectedNetProfit >= 0;

  return (
    <div className="relative min-h-[calc(100dvh-69px)] overflow-hidden">
      <PageBackdrop variant="split" scrimClassName="bg-[#09090B]/84" />
      <main className="relative z-10 mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8 lg:py-10">
      {/* Workspace Header & Tab Bar */}
      <div className="flex flex-col gap-4 border-b border-white/10 pb-5 sm:pb-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="flex items-start justify-between gap-3">
            <h1 className="font-display text-xl font-bold tracking-tight text-[#F4F4F0] sm:text-2xl">
              {config.title} — Organizer Planner
            </h1>
            <button
              type="button"
              onClick={onSessionExpired}
              className="min-h-[40px] shrink-0 rounded-md border border-white/15 px-3 py-2 text-xs font-medium text-[#D4D4D8] hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] lg:hidden whitespace-nowrap cursor-pointer"
            >
              Lock Session
            </button>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#A1A1AA]">
            {storage?.mode === 'mongodb' ? (
              <span className="text-[#22C55E]">
                Connected to MongoDB ({storage.databaseName})
              </span>
            ) : (
              <>
                <span>
                  Preview Local Store ({storage?.databaseName}) ·{' '}
                  {storage?.connectionError
                    ? storage.connectionError
                    : 'Add MONGODB_URI in Secrets to connect MongoDB Atlas'}
                </span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleRetryMongo}
                  className="underline decoration-white/30 underline-offset-2 hover:text-[#F4F4F0] cursor-pointer"
                >
                  Retry MongoDB
                </button>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>
              Birr Gate:{' '}
              {birrGate?.configured ? (
                <span className="text-[#22C55E]">Live Gateway</span>
              ) : (
                <span className="text-[#F59E0B]">Sandbox Preview ({projection.totalDepositsCollected} ETB collected)</span>
              )}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div
            role="tablist"
            aria-label="Organizer sections"
            className="grid w-full grid-cols-3 items-center gap-1 rounded-lg border border-white/10 bg-[#121215] p-1 sm:inline-flex sm:w-auto sm:gap-1.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'revenue'}
              onClick={() => onTabChange('revenue')}
              className={`min-h-[44px] rounded-md px-2 py-2 text-center text-xs font-medium transition-colors whitespace-nowrap sm:min-h-[40px] sm:px-3.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] cursor-pointer ${
                activeTab === 'revenue'
                  ? 'bg-[#F59E0B] text-[#09090B] font-semibold'
                  : 'text-[#A1A1AA] hover:text-[#F4F4F0]'
              }`}
            >
              <span className="sm:hidden">Revenue</span>
              <span className="hidden sm:inline">Revenue &amp; Break-Even</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'guests'}
              onClick={() => onTabChange('guests')}
              className={`min-h-[44px] rounded-md px-2 py-2 text-center text-xs font-medium transition-colors whitespace-nowrap sm:min-h-[40px] sm:px-3.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] cursor-pointer ${
                activeTab === 'guests'
                  ? 'bg-[#F59E0B] text-[#09090B] font-semibold'
                  : 'text-[#A1A1AA] hover:text-[#F4F4F0]'
              }`}
            >
              <span className="sm:hidden">Guests ({entries.length})</span>
              <span className="hidden sm:inline">Waitlist Guests ({entries.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'settings'}
              onClick={() => onTabChange('settings')}
              className={`min-h-[44px] rounded-md px-2 py-2 text-center text-xs font-medium transition-colors whitespace-nowrap sm:min-h-[40px] sm:px-3.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] cursor-pointer ${
                activeTab === 'settings'
                  ? 'bg-[#F59E0B] text-[#09090B] font-semibold'
                  : 'text-[#A1A1AA] hover:text-[#F4F4F0]'
              }`}
            >
              <span className="sm:hidden">Settings</span>
              <span className="hidden sm:inline">Event &amp; Tiers</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onSessionExpired}
            className="hidden min-h-[40px] rounded-md border border-white/15 px-3.5 py-2 text-xs font-medium text-[#D4D4D8] hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] lg:inline-flex lg:items-center whitespace-nowrap shrink-0 cursor-pointer"
          >
            Lock Session
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-5 rounded-md border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="mt-5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200"
        >
          {notice}
        </div>
      )}

      {/* TAB 1: REVENUE & BREAK-EVEN */}
      {activeTab === 'revenue' && (
        <div className="mt-6 space-y-6 sm:mt-8 sm:space-y-8">
          {/* Top KPI Strip */}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <div className="rounded-lg border border-white/10 bg-[#121215] p-3.5 sm:p-5">
              <p className="text-[11px] text-[#A1A1AA] sm:text-xs">Projected Gross Revenue</p>
              <p
                data-testid="kpi-gross-revenue"
                className="mt-1.5 font-mono text-lg font-semibold text-[#F4F4F0] tabular-nums sm:mt-2 sm:text-2xl"
              >
                {formatCurrency(projection.totalProjectedGrossRevenue)}
              </p>
              <p className="mt-1 text-[11px] text-[#A1A1AA] tabular-nums sm:text-xs">
                Tickets {formatCurrency(projection.projectedTicketRevenue)} + Bar{' '}
                {formatCurrency(projection.projectedBarRevenue)}
              </p>
            </div>

            <div className="rounded-lg border border-white/10 bg-[#121215] p-3.5 sm:p-5">
              <p className="text-[11px] text-[#A1A1AA] sm:text-xs">Total Planned Budget</p>
              <p
                data-testid="kpi-total-budget"
                className="mt-1.5 font-mono text-lg font-semibold text-[#F4F4F0] tabular-nums sm:mt-2 sm:text-2xl"
              >
                {formatCurrency(projection.totalBudgetWithContingency)}
              </p>
              <p className="mt-1 text-[11px] text-[#A1A1AA] tabular-nums sm:text-xs">
                Base {formatCurrency(projection.totalBaseExpenses)} + {contingencyPct}%
                buffer
              </p>
            </div>

            <div className="rounded-lg border border-white/10 bg-[#121215] p-3.5 sm:p-5">
              <p className="text-[11px] text-[#A1A1AA] sm:text-xs">Projected Net Profit</p>
              <p
                data-testid="kpi-net-profit"
                className={`mt-1.5 font-mono text-lg font-semibold tabular-nums sm:mt-2 sm:text-2xl ${
                  isProfitable ? 'text-[#22C55E]' : 'text-[#EF4444]'
                }`}
              >
                {formatCurrency(projection.projectedNetProfit)}
              </p>
              <p className="mt-1 text-[11px] text-[#D4D4D8] sm:text-xs">
                {isProfitable ? 'Profitable above break-even' : 'Shortfall — raise price or cut costs'}
              </p>
            </div>

            <div className="rounded-lg border border-white/10 bg-[#121215] p-3.5 sm:p-5">
              <p className="text-[11px] text-[#A1A1AA] sm:text-xs">Break-Even Headcount</p>
              <p
                data-testid="kpi-breakeven"
                className="mt-1.5 font-mono text-lg font-semibold text-[#F59E0B] tabular-nums sm:mt-2 sm:text-2xl"
              >
                {projection.breakEvenGuests} guests
              </p>
              <p className="mt-1 text-[11px] text-[#A1A1AA] tabular-nums sm:text-xs">
                {projection.projectedPaidGuests} projected paid ({projection.capacityFillPct}% cap)
              </p>
            </div>
          </div>

          {/* Break-Even & Sellout Trajectory Bar */}
          <section className="rounded-lg border border-white/10 bg-[#121215] p-4 sm:p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F4F4F0]">
                  Break-Even &amp; Full-Capacity Trajectory
                </h2>
                <p className="mt-0.5 text-xs text-[#A1A1AA] tabular-nums">
                  {projection.projectedPaidGuests} of {projection.breakEvenGuests} guests needed to cover budget ({projection.breakEvenProgressPct}% reached)
                </p>
              </div>
              <div className="text-left sm:text-right">
                <p className="text-xs text-[#A1A1AA]">
                  Sellout Potential ({config.totalCapacity} cap)
                </p>
                <p className="font-mono text-sm font-semibold text-[#F4F4F0] tabular-nums">
                  {formatCurrency(projection.maxCapacityGrossRevenue)} gross ·{' '}
                  <span
                    className={
                      projection.maxCapacityNetProfit >= 0
                        ? 'text-[#22C55E]'
                        : 'text-[#EF4444]'
                    }
                  >
                    {formatCurrency(projection.maxCapacityNetProfit)} net
                  </span>
                </p>
              </div>
            </div>
            <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  isProfitable ? 'bg-[#22C55E]' : 'bg-[#F59E0B]'
                }`}
                style={{ width: `${projection.breakEvenProgressPct}%` }}
              />
            </div>
          </section>

          <RevenueBreakdownChart
            projection={projection}
            expenses={config.expenses}
            contingencyPct={contingencyPct}
          />

          {/* What-If Simulator + Tier Revenue */}
          <div className="grid grid-cols-1 gap-6 sm:gap-8 lg:grid-cols-12">
            <section className="rounded-lg border border-white/10 bg-[#121215] p-4 sm:p-6 lg:col-span-5">
              <div className="flex items-center justify-between gap-4">
                <h2 className="font-display text-lg font-semibold text-[#F4F4F0]">
                  Scenario Simulator
                </h2>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveScenarioDefaults}
                  className="min-h-[40px] rounded-md border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-[#F4F4F0] hover:bg-white/10 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  Save Defaults
                </button>
              </div>
              <p className="mt-1 text-xs text-[#A1A1AA]">
                Test how waitlist conversion and bar spend shift your net outcome.
              </p>

              <div className="mt-5 space-y-5 sm:mt-6">
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="sim-conversion" className="font-medium text-[#D4D4D8]">
                      Waitlist Conversion Rate
                    </label>
                    <span className="font-mono font-semibold text-[#F59E0B] tabular-nums">
                      {conversionRatePct}%
                    </span>
                  </div>
                  <input
                    id="sim-conversion"
                    type="range"
                    min={40}
                    max={100}
                    step={5}
                    value={conversionRatePct}
                    onChange={(e) => setConversionRatePct(Number(e.target.value))}
                    className="mt-2 h-8 w-full accent-[#F59E0B] cursor-pointer sm:h-6"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="sim-bar" className="font-medium text-[#D4D4D8]">
                      Avg Bar Spend per Guest
                    </label>
                    <span className="font-mono font-semibold text-[#F59E0B] tabular-nums">
                      {formatCurrency(avgBarSpendPerGuest)}
                    </span>
                  </div>
                  <input
                    id="sim-bar"
                    type="range"
                    min={0}
                    max={5000}
                    step={100}
                    value={avgBarSpendPerGuest}
                    onChange={(e) => setAvgBarSpendPerGuest(Number(e.target.value))}
                    className="mt-2 h-8 w-full accent-[#F59E0B] cursor-pointer sm:h-6"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="sim-contingency" className="font-medium text-[#D4D4D8]">
                      Budget Contingency Buffer
                    </label>
                    <span className="font-mono font-semibold text-[#F59E0B] tabular-nums">
                      {contingencyPct}%
                    </span>
                  </div>
                  <input
                    id="sim-contingency"
                    type="range"
                    min={0}
                    max={25}
                    step={1}
                    value={contingencyPct}
                    onChange={(e) => setContingencyPct(Number(e.target.value))}
                    className="mt-2 h-8 w-full accent-[#F59E0B] cursor-pointer sm:h-6"
                  />
                </div>
              </div>

              <div className="mt-5 border-t border-white/10 pt-4 text-xs text-[#A1A1AA] sm:mt-6">
                <div className="flex justify-between gap-3 py-1">
                  <span>Confirmed ticket revenue locked</span>
                  <span className="shrink-0 font-mono text-[#F4F4F0] tabular-nums">
                    {formatCurrency(projection.confirmedTicketRevenue)}
                  </span>
                </div>
                <div className="flex justify-between gap-3 py-1">
                  <span>Active waitlist demand</span>
                  <span className="shrink-0 font-mono text-[#F4F4F0] tabular-nums">
                    {projection.totalRequestedGuests} guests
                  </span>
                </div>
              </div>
            </section>

            {/* Tier Breakdown: Mobile Cards + Desktop Table */}
            <section className="rounded-lg border border-white/10 bg-[#121215] p-4 sm:p-6 lg:col-span-7">
              <h2 className="font-display text-lg font-semibold text-[#F4F4F0]">
                Waitlist Demand by Tier
              </h2>
              <p className="mt-1 text-xs text-[#A1A1AA]">
                Confirmed guests count at 100%; pending/invited convert at {conversionRatePct}%.
              </p>

              {/* Mobile Tier Cards */}
              <div className="mt-4 space-y-3 md:hidden">
                {projection.tierBreakdown.map((tier) => (
                  <div
                    key={tier.tierId}
                    className="rounded-md border border-white/10 bg-[#09090B] p-3.5 tabular-nums"
                  >
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="font-medium text-[#F4F4F0]">{tier.tierName}</span>
                      <span className="shrink-0 font-mono text-sm font-semibold text-[#F59E0B]">
                        {formatCurrency(tier.projectedTicketRevenue)}
                      </span>
                    </div>
                    <div className="mt-2.5 grid grid-cols-4 gap-2 border-t border-white/10 pt-2.5 text-xs">
                      <div>
                        <span className="block text-[11px] text-[#71717A]">Price</span>
                        <span className="font-mono text-[#D4D4D8]">{formatCurrency(tier.price)}</span>
                      </div>
                      <div>
                        <span className="block text-[11px] text-[#71717A]">Cap</span>
                        <span className="font-mono text-[#A1A1AA]">{tier.capacity}</span>
                      </div>
                      <div>
                        <span className="block text-[11px] text-[#71717A]">Req.</span>
                        <span className="font-mono text-[#D4D4D8]">{tier.requestedGuests}</span>
                      </div>
                      <div>
                        <span className="block text-[11px] text-[#71717A]">Est. Paid</span>
                        <span className="font-mono text-[#F4F4F0]">{tier.projectedPaidGuests}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Tier Table */}
              <div className="mt-5 hidden overflow-x-auto md:block">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-white/10 text-xs text-[#A1A1AA]">
                      <th className="py-2.5 pr-4 font-medium">Tier</th>
                      <th className="px-3 py-2.5 text-right font-medium">Price</th>
                      <th className="px-3 py-2.5 text-right font-medium">Cap</th>
                      <th className="px-3 py-2.5 text-right font-medium">Requested</th>
                      <th className="px-3 py-2.5 text-right font-medium">Est. Paid</th>
                      <th className="py-2.5 pl-3 text-right font-medium">Est. Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10 tabular-nums">
                    {projection.tierBreakdown.map((tier) => (
                      <tr key={tier.tierId} className="hover:bg-white/[0.02]">
                        <td className="py-3 pr-4 font-medium text-[#F4F4F0]">
                          {tier.tierName}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-[#D4D4D8] whitespace-nowrap">
                          {formatCurrency(tier.price)}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-[#A1A1AA]">
                          {tier.capacity}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-[#D4D4D8]">
                          {tier.requestedGuests}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-[#F4F4F0]">
                          {tier.projectedPaidGuests}
                        </td>
                        <td className="py-3 pl-3 text-right font-mono font-semibold text-[#F59E0B]">
                          {formatCurrency(tier.projectedTicketRevenue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          {/* Party Cost & Budget Ledger */}
          <section className="rounded-lg border border-white/10 bg-[#121215] p-4 sm:p-6">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#F4F4F0]">
                  Party Budget &amp; Cost Ledger
                </h2>
                <p className="text-xs text-[#A1A1AA]">
                  Add venue, sound, talent, security, and bar expenses to keep break-even accurate.
                </p>
              </div>
              <p className="font-mono text-sm font-semibold text-[#F4F4F0] tabular-nums">
                Base Total: {formatCurrency(projection.totalBaseExpenses)}
              </p>
            </div>

            {/* Mobile Budget Ledger List */}
            <div className="mt-4 divide-y divide-white/10 border-t border-white/10 md:hidden">
              {config.expenses.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="text-[11px] font-medium text-[#A1A1AA]">{item.category}</p>
                    <p className="truncate text-sm font-medium text-[#F4F4F0]">{item.label}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-sm font-medium text-[#F4F4F0] tabular-nums">
                      {formatCurrency(item.amount)}
                    </span>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleRemoveExpense(item.id)}
                      aria-label={`Remove expense ${item.label}`}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-[#A1A1AA] hover:bg-red-500/10 hover:text-red-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Budget Ledger Table */}
            <div className="mt-5 hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-white/10 text-xs text-[#A1A1AA]">
                    <th className="py-2.5 pr-4 font-medium">Category</th>
                    <th className="px-3 py-2.5 font-medium">Expense Item</th>
                    <th className="px-3 py-2.5 text-right font-medium">Amount</th>
                    <th className="py-2.5 pl-3 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {config.expenses.map((item) => (
                    <tr key={item.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 pr-4 text-xs text-[#A1A1AA]">{item.category}</td>
                      <td className="px-3 py-3 font-medium text-[#F4F4F0]">{item.label}</td>
                      <td className="px-3 py-3 text-right font-mono text-[#F4F4F0] tabular-nums">
                        {formatCurrency(item.amount)}
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => handleRemoveExpense(item.id)}
                          aria-label={`Remove expense ${item.label}`}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded px-3 py-1.5 text-xs text-[#A1A1AA] hover:bg-red-500/10 hover:text-red-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <form
              onSubmit={handleAddExpense}
              className="mt-5 grid grid-cols-2 gap-3 border-t border-white/10 pt-5 sm:grid-cols-12"
            >
              <div className="col-span-1 sm:col-span-3">
                <label htmlFor="exp-cat" className="sr-only">
                  Expense Category
                </label>
                <select
                  id="exp-cat"
                  value={newExpCategory}
                  onChange={(e) => setNewExpCategory(e.target.value)}
                  className="min-h-[44px] w-full rounded-md border border-white/15 bg-[#09090B] px-3 py-2 text-sm text-[#F4F4F0] focus:border-[#F59E0B] focus:outline-none sm:min-h-[40px]"
                >
                  <option value="Venue">Venue</option>
                  <option value="Production">Production</option>
                  <option value="Talent">Talent</option>
                  <option value="Operations">Operations</option>
                  <option value="Hospitality">Hospitality</option>
                  <option value="Marketing">Marketing</option>
                </select>
              </div>
              <div className="col-span-1 sm:order-3 sm:col-span-2">
                <label htmlFor="exp-amount" className="sr-only">
                  Amount in ETB
                </label>
                <input
                  id="exp-amount"
                  type="number"
                  min={0}
                  step={100}
                  value={newExpAmount}
                  onChange={(e) => setNewExpAmount(e.target.value)}
                  placeholder="Amount (ETB)"
                  className="min-h-[44px] w-full rounded-md border border-white/15 bg-[#09090B] px-3 py-2 font-mono text-sm text-[#F4F4F0] placeholder-[#52525B] focus:border-[#F59E0B] focus:outline-none sm:min-h-[40px]"
                />
              </div>
              <div className="col-span-2 sm:order-2 sm:col-span-5">
                <label htmlFor="exp-label" className="sr-only">
                  Expense Description
                </label>
                <input
                  id="exp-label"
                  type="text"
                  value={newExpLabel}
                  onChange={(e) => setNewExpLabel(e.target.value)}
                  placeholder="Expense label (e.g. Photographer + Film)"
                  className="min-h-[44px] w-full rounded-md border border-white/15 bg-[#09090B] px-3 py-2 text-sm text-[#F4F4F0] placeholder-[#52525B] focus:border-[#F59E0B] focus:outline-none sm:min-h-[40px]"
                />
              </div>
              <div className="col-span-2 sm:order-4 sm:col-span-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-md bg-[#F59E0B] px-4 py-2 text-xs font-semibold text-[#09090B] hover:bg-[#FBBF24] disabled:opacity-60 sm:min-h-[40px] whitespace-nowrap cursor-pointer"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Add Expense</span>
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* TAB 2: WAITLIST GUESTS */}
      {activeTab === 'guests' && (
        <div className="mt-6 space-y-5 sm:mt-8 sm:space-y-6">
          {/* Deposit Summary Metrics */}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <div className="rounded-lg border border-white/10 bg-[#121215] p-3.5 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-medium text-[#A1A1AA] sm:text-xs">Total Deposits Paid</p>
                <ShieldCheck className="h-4 w-4 shrink-0 text-[#22C55E]" aria-hidden="true" />
              </div>
              <p className="mt-1.5 font-mono text-xl font-bold text-[#22C55E] tabular-nums sm:text-2xl">
                {formatCurrency(depositStats.totalCollectedEtb)}
              </p>
              <p className="mt-0.5 text-[11px] text-[#A1A1AA] sm:text-xs">
                {depositStats.paidCount} verified guests
              </p>
            </div>

            <button
              type="button"
              onClick={() => setDepositFilter('paid')}
              className={`rounded-lg border p-3.5 text-left transition-colors sm:p-4 cursor-pointer ${
                depositFilter === 'paid'
                  ? 'border-[#22C55E]/60 bg-[#22C55E]/10'
                  : 'border-white/10 bg-[#121215] hover:border-white/20'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-medium text-[#A1A1AA] sm:text-xs">Paid (50 ETB)</p>
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#22C55E]" aria-hidden="true" />
              </div>
              <p className="mt-1.5 font-mono text-xl font-bold text-[#F4F4F0] tabular-nums sm:text-2xl">
                {depositStats.paidCount}
              </p>
              <p className="mt-0.5 text-[11px] text-[#22C55E] sm:text-xs">Tap to filter paid</p>
            </button>

            <button
              type="button"
              onClick={() => setDepositFilter('pending')}
              className={`rounded-lg border p-3.5 text-left transition-colors sm:p-4 cursor-pointer ${
                depositFilter === 'pending'
                  ? 'border-[#F59E0B]/60 bg-[#F59E0B]/10'
                  : 'border-white/10 bg-[#121215] hover:border-white/20'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-medium text-[#A1A1AA] sm:text-xs">Pending Birr Gate</p>
                <Clock className="h-4 w-4 shrink-0 text-[#F59E0B]" aria-hidden="true" />
              </div>
              <p className="mt-1.5 font-mono text-xl font-bold text-[#F4F4F0] tabular-nums sm:text-2xl">
                {depositStats.pendingCount}
              </p>
              <p className="mt-0.5 text-[11px] text-[#F59E0B] sm:text-xs">Awaiting verification</p>
            </button>

            <button
              type="button"
              onClick={() => setDepositFilter('unpaid')}
              className={`rounded-lg border p-3.5 text-left transition-colors sm:p-4 cursor-pointer ${
                depositFilter === 'unpaid'
                  ? 'border-white/40 bg-white/10'
                  : 'border-white/10 bg-[#121215] hover:border-white/20'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-medium text-[#A1A1AA] sm:text-xs">Unpaid / Skipped</p>
                <span className="h-2 w-2 shrink-0 rounded-full bg-[#71717A]" aria-hidden="true" />
              </div>
              <p className="mt-1.5 font-mono text-xl font-bold text-[#F4F4F0] tabular-nums sm:text-2xl">
                {depositStats.unpaidCount}
              </p>
              <p className="mt-0.5 text-[11px] text-[#A1A1AA] sm:text-xs">No deposit started</p>
            </button>
          </div>

          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              <div className="w-full sm:max-w-xs">
                <label htmlFor="guest-search" className="sr-only">
                  Search waitlist guests
                </label>
                <input
                  id="guest-search"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search name, email, txRef..."
                  className="min-h-[44px] w-full rounded-md border border-white/15 bg-[#121215] px-3.5 py-2 text-sm text-[#F4F4F0] placeholder-[#52525B] focus:border-[#F59E0B] focus:outline-none sm:min-h-[40px]"
                />
              </div>

              {/* Deposit Status Filter */}
              <div
                role="group"
                aria-label="Filter by deposit status"
                className="grid w-full grid-cols-2 gap-1 rounded-lg border border-white/10 bg-[#121215] p-1 sm:inline-flex sm:w-auto sm:flex-wrap"
              >
                {(
                  [
                    { id: 'all', label: `All (${depositStats.totalCount})` },
                    { id: 'paid', label: `Paid (${depositStats.paidCount})` },
                    { id: 'pending', label: `Pending (${depositStats.pendingCount})` },
                    { id: 'unpaid', label: `Unpaid (${depositStats.unpaidCount})` },
                  ] as { id: DepositFilter; label: string }[]
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setDepositFilter(item.id)}
                    className={`min-h-[40px] rounded px-2.5 py-1.5 text-center text-xs font-medium transition-colors whitespace-nowrap sm:min-h-[32px] sm:py-1 cursor-pointer ${
                      depositFilter === item.id
                        ? 'bg-[#F59E0B] text-[#09090B] font-semibold'
                        : 'text-[#A1A1AA] hover:text-[#F4F4F0]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {/* Waitlist Status Filter */}
              <div
                role="group"
                aria-label="Filter by waitlist status"
                className="flex w-full flex-wrap items-center gap-1 rounded-lg border border-white/10 bg-[#121215] p-1 sm:w-auto"
              >
                {(['all', 'pending', 'invited', 'confirmed', 'declined'] as StatusFilter[]).map(
                  (status) => (
                    <button
                      key={status}
                      type="button"
                      onClick={() => setStatusFilter(status)}
                      className={`min-h-[38px] flex-1 rounded px-2.5 py-1 text-center text-xs font-medium capitalize transition-colors whitespace-nowrap sm:min-h-[32px] sm:flex-none cursor-pointer ${
                        statusFilter === status
                          ? 'bg-white/15 text-[#F4F4F0]'
                          : 'text-[#A1A1AA] hover:text-[#F4F4F0]'
                      }`}
                    >
                      {status}
                    </button>
                  )
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:flex sm:items-center sm:gap-2">
              <button
                type="button"
                onClick={() => void fetchDashboard()}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md border border-white/15 bg-[#121215] px-3.5 py-2 text-xs font-medium text-[#F4F4F0] hover:bg-white/5 sm:min-h-[40px] whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5 text-[#A1A1AA]" aria-hidden="true" />
                <span>Refresh</span>
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md border border-white/15 bg-[#121215] px-4 py-2 text-xs font-medium text-[#F4F4F0] hover:bg-white/5 sm:min-h-[40px] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="h-4 w-4 text-[#F59E0B]" aria-hidden="true" />
                <span>Export CSV</span>
              </button>
            </div>
          </div>

          {filteredEntries.length === 0 ? (
            <div className="rounded-lg border border-white/10 bg-[#121215] p-8 text-center sm:p-10">
              <p className="text-sm font-medium text-[#F4F4F0]">
                No waitlist entries match your filter.
              </p>
              <p className="mt-1 text-xs text-[#A1A1AA]">
                Clear your search or switch deposit/status filters to see all reservations.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Guest Cards (door & phone check-in ready) */}
              <div className="space-y-3 md:hidden">
                {filteredEntries.map((entry) => {
                  const tier = config.tiers.find((t) => t.id === entry.tierId);
                  const estSpend = (tier?.price ?? 0) * entry.partySize;
                  const depositStatus: DepositStatus = entry.depositStatus ?? 'unpaid';
                  const isVerifying = verifyingId === entry.id;

                  return (
                    <article
                      key={entry.id}
                      className="rounded-lg border border-white/10 bg-[#121215] p-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="truncate font-display text-base font-semibold text-[#F4F4F0]">
                            {entry.name}
                          </h3>
                          <p className="mt-0.5 break-all text-xs text-[#A1A1AA]">
                            {entry.email}
                            {entry.handleOrPhone ? ` · ${entry.handleOrPhone}` : ''}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 text-xs font-medium capitalize ${
                            entry.status === 'confirmed'
                              ? 'text-[#22C55E]'
                              : entry.status === 'invited'
                                ? 'text-[#F59E0B]'
                                : entry.status === 'declined'
                                  ? 'text-[#EF4444]'
                                  : 'text-[#D4D4D8]'
                          }`}
                        >
                          {entry.status}
                        </span>
                      </div>

                      {entry.note && (
                        <p className="mt-2 text-xs text-[#71717A]">{entry.note}</p>
                      )}

                      <div className="mt-3 grid grid-cols-3 gap-2 border-t border-white/10 pt-3 text-xs tabular-nums">
                        <div>
                          <span className="block text-[11px] text-[#71717A]">Tier</span>
                          <span className="font-medium text-[#D4D4D8]">
                            {tier?.name ?? entry.tierId}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[11px] text-[#71717A]">Party Size</span>
                          <span className="font-mono text-[#F4F4F0]">
                            {entry.partySize} {entry.partySize === 1 ? 'guest' : 'guests'}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="block text-[11px] text-[#71717A]">Est. Spend</span>
                          <span className="font-mono font-semibold text-[#F59E0B]">
                            {formatCurrency(estSpend)}
                          </span>
                        </div>
                      </div>

                      <div className="mt-3 space-y-2 border-t border-white/10 pt-3 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#71717A]">Birr Gate Deposit</span>
                          {depositStatus === 'paid' ? (
                            <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#22C55E]">
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              50 ETB Paid
                            </span>
                          ) : depositStatus === 'pending' ? (
                            <span className="font-medium text-[#F59E0B]">Pending Birr Gate</span>
                          ) : depositStatus === 'failed' ? (
                            <span className="font-medium text-[#EF4444]">Failed</span>
                          ) : (
                            <span className="text-[#71717A]">Unpaid</span>
                          )}
                        </div>

                        {entry.depositTxRef && (
                          <div className="flex items-center justify-between gap-2 rounded bg-[#09090B] px-2.5 py-1.5 font-mono text-[11px] text-[#A1A1AA]">
                            <span className="truncate">{entry.depositTxRef}</span>
                            <button
                              type="button"
                              title="Copy Transaction Reference"
                              aria-label={`Copy transaction reference ${entry.depositTxRef}`}
                              onClick={() => {
                                void navigator.clipboard?.writeText(entry.depositTxRef || '');
                                setCopiedTx(entry.depositTxRef || null);
                                setTimeout(() => setCopiedTx(null), 1500);
                              }}
                              className="inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center text-[#71717A] hover:text-[#F4F4F0] cursor-pointer"
                            >
                              {copiedTx === entry.depositTxRef ? (
                                <Check className="h-3.5 w-3.5 text-[#22C55E]" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        )}

                        {entry.depositReceipt && (
                          <p className="font-mono text-[11px] text-[#71717A]">
                            Receipt: {entry.depositReceipt}
                          </p>
                        )}

                        <div className="grid grid-cols-2 gap-2 pt-1">
                          {entry.depositTxRef && depositStatus !== 'paid' && (
                            <button
                              type="button"
                              disabled={isVerifying}
                              onClick={() => handleVerifyGuestDeposit(entry.id, entry.name)}
                              className="min-h-[44px] rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-2 text-xs font-medium text-[#F59E0B] hover:bg-[#F59E0B]/20 disabled:opacity-50 cursor-pointer"
                            >
                              {isVerifying ? 'Checking...' : 'Verify Birr Gate'}
                            </button>
                          )}

                          {depositStatus !== 'paid' ? (
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleToggleDepositStatus(entry.id, 'paid', entry.name)}
                              className={`min-h-[44px] rounded border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50 cursor-pointer ${
                                !entry.depositTxRef ? 'col-span-2' : ''
                              }`}
                            >
                              Mark Paid
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleToggleDepositStatus(entry.id, 'unpaid', entry.name)}
                              className="col-span-2 min-h-[44px] rounded border border-white/10 px-3 py-2 text-xs text-[#A1A1AA] hover:text-[#F4F4F0] disabled:opacity-50 cursor-pointer"
                            >
                              Mark Unpaid
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap gap-2 border-t border-white/10 pt-3">
                        {entry.status !== 'invited' && entry.status !== 'confirmed' && (
                          <button
                            type="button"
                            onClick={() => handleUpdateGuestStatus(entry.id, 'invited')}
                            aria-label={`Invite ${entry.name}`}
                            className="min-h-[44px] flex-1 rounded border border-white/15 px-3 py-2 text-xs font-medium text-[#F4F4F0] hover:bg-white/10 cursor-pointer"
                          >
                            Invite
                          </button>
                        )}
                        {entry.status !== 'confirmed' && (
                          <button
                            type="button"
                            onClick={() => handleUpdateGuestStatus(entry.id, 'confirmed')}
                            aria-label={`Confirm ${entry.name}`}
                            className="min-h-[44px] flex-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                          >
                            Confirm
                          </button>
                        )}
                        {entry.status !== 'declined' && (
                          <button
                            type="button"
                            onClick={() => handleUpdateGuestStatus(entry.id, 'declined')}
                            aria-label={`Decline ${entry.name}`}
                            className="min-h-[44px] flex-1 rounded border border-white/15 px-3 py-2 text-xs text-[#A1A1AA] hover:bg-white/5 cursor-pointer"
                          >
                            Decline
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDeleteGuest(entry.id)}
                          aria-label={`Delete ${entry.name}`}
                          className="min-h-[44px] rounded border border-white/10 px-3 py-2 text-xs text-[#A1A1AA] hover:text-red-300 cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>

              {/* Desktop Waitlist Table */}
              <div className="hidden overflow-x-auto rounded-lg border border-white/10 bg-[#121215] md:block">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-white/10 text-xs text-[#A1A1AA]">
                      <th className="px-4 py-3 font-medium">Guest</th>
                      <th className="px-4 py-3 font-medium">Tier</th>
                      <th className="px-4 py-3 text-right font-medium">Size</th>
                      <th className="px-4 py-3 text-right font-medium">Est. Spend</th>
                      <th className="px-4 py-3 font-medium">Deposit &amp; Birr Gate Ref</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {filteredEntries.map((entry) => {
                      const tier = config.tiers.find((t) => t.id === entry.tierId);
                      const estSpend = (tier?.price ?? 0) * entry.partySize;
                      const depositStatus: DepositStatus = entry.depositStatus ?? 'unpaid';
                      const isVerifying = verifyingId === entry.id;
                      return (
                        <tr key={entry.id} className="hover:bg-white/[0.02]">
                          <td className="px-4 py-3">
                            <div className="font-medium text-[#F4F4F0]">{entry.name}</div>
                            <div className="text-xs text-[#A1A1AA]">
                              {entry.email}
                              {entry.handleOrPhone ? ` · ${entry.handleOrPhone}` : ''}
                            </div>
                            {entry.note && (
                              <div className="mt-0.5 text-xs text-[#71717A]">{entry.note}</div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs text-[#D4D4D8]">
                            {tier?.name ?? entry.tierId}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-[#F4F4F0] tabular-nums">
                            {entry.partySize}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-[#F59E0B] tabular-nums whitespace-nowrap">
                            {formatCurrency(estSpend)}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            <div className="flex flex-col gap-1">
                              <div>
                                {depositStatus === 'paid' ? (
                                  <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#22C55E]">
                                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                    50 ETB Paid
                                  </span>
                                ) : depositStatus === 'pending' ? (
                                  <span className="font-medium text-[#F59E0B]">Pending Birr Gate</span>
                                ) : depositStatus === 'failed' ? (
                                  <span className="font-medium text-[#EF4444]">Failed</span>
                                ) : (
                                  <span className="text-[#71717A]">Unpaid</span>
                                )}
                              </div>

                              {entry.depositTxRef && (
                                <div className="flex items-center gap-1.5 font-mono text-[11px] text-[#A1A1AA]">
                                  <span>{entry.depositTxRef}</span>
                                  <button
                                    type="button"
                                    title="Copy Transaction Reference"
                                    onClick={() => {
                                      void navigator.clipboard?.writeText(entry.depositTxRef || '');
                                      setCopiedTx(entry.depositTxRef || null);
                                      setTimeout(() => setCopiedTx(null), 1500);
                                    }}
                                    className="text-[#71717A] hover:text-[#F4F4F0] cursor-pointer"
                                  >
                                    {copiedTx === entry.depositTxRef ? (
                                      <Check className="h-3 w-3 text-[#22C55E]" />
                                    ) : (
                                      <Copy className="h-3 w-3" />
                                    )}
                                  </button>
                                </div>
                              )}

                              {entry.depositReceipt && (
                                <div className="font-mono text-[11px] text-[#71717A]">
                                  Rcpt: {entry.depositReceipt}
                                </div>
                              )}

                              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                {entry.depositTxRef && depositStatus !== 'paid' && (
                                  <button
                                    type="button"
                                    disabled={isVerifying}
                                    onClick={() => handleVerifyGuestDeposit(entry.id, entry.name)}
                                    className="rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2 py-0.5 text-[11px] font-medium text-[#F59E0B] hover:bg-[#F59E0B]/20 disabled:opacity-50 cursor-pointer"
                                  >
                                    {isVerifying ? 'Checking...' : 'Verify Birr Gate'}
                                  </button>
                                )}

                                {depositStatus !== 'paid' ? (
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => handleToggleDepositStatus(entry.id, 'paid', entry.name)}
                                    className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50 cursor-pointer"
                                  >
                                    Mark Paid
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => handleToggleDepositStatus(entry.id, 'unpaid', entry.name)}
                                    className="rounded border border-white/10 px-2 py-0.5 text-[11px] text-[#71717A] hover:text-[#F4F4F0] disabled:opacity-50 cursor-pointer"
                                  >
                                    Mark Unpaid
                                  </button>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`text-xs font-medium capitalize ${
                                entry.status === 'confirmed'
                                  ? 'text-[#22C55E]'
                                  : entry.status === 'invited'
                                    ? 'text-[#F59E0B]'
                                    : entry.status === 'declined'
                                      ? 'text-[#EF4444]'
                                      : 'text-[#D4D4D8]'
                              }`}
                            >
                              {entry.status}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-2">
                              {entry.status !== 'invited' && entry.status !== 'confirmed' && (
                                <button
                                  type="button"
                                  onClick={() => handleUpdateGuestStatus(entry.id, 'invited')}
                                  aria-label={`Invite ${entry.name}`}
                                  className="min-h-[40px] rounded border border-white/15 px-3 py-1.5 text-xs text-[#F4F4F0] hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] whitespace-nowrap cursor-pointer"
                                >
                                  Invite
                                </button>
                              )}
                              {entry.status !== 'confirmed' && (
                                <button
                                  type="button"
                                  onClick={() => handleUpdateGuestStatus(entry.id, 'confirmed')}
                                  aria-label={`Confirm ${entry.name}`}
                                  className="min-h-[40px] rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-300 hover:bg-emerald-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] whitespace-nowrap cursor-pointer"
                                >
                                  Confirm
                                </button>
                              )}
                              {entry.status !== 'declined' && (
                                <button
                                  type="button"
                                  onClick={() => handleUpdateGuestStatus(entry.id, 'declined')}
                                  aria-label={`Decline ${entry.name}`}
                                  className="min-h-[40px] rounded border border-white/15 px-3 py-1.5 text-xs text-[#A1A1AA] hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] whitespace-nowrap cursor-pointer"
                                >
                                  Decline
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleDeleteGuest(entry.id)}
                                aria-label={`Delete ${entry.name}`}
                                className="min-h-[40px] rounded px-3 py-1.5 text-xs text-[#A1A1AA] hover:text-red-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] cursor-pointer"
                              >
                                Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: EVENT & TIERS SETTINGS */}
      {activeTab === 'settings' && (
        <EventSettingsEditor
          config={config}
          saving={saving}
          onSave={(updated) => persistConfig(updated, 'Event & ticket tier settings saved.')}
        />
      )}
      </main>
    </div>
  );
}

interface EventSettingsEditorProps {
  config: EventConfig;
  saving: boolean;
  onSave: (nextConfig: EventConfig) => Promise<void>;
}

function EventSettingsEditor({ config, saving, onSave }: EventSettingsEditorProps) {
  const [draft, setDraft] = useState<EventConfig>(() => structuredClone(config));

  useEffect(() => {
    setDraft(structuredClone(config));
  }, [config]);

  function handleTierChange(
    tierId: string,
    field: 'name' | 'price' | 'capacity' | 'description',
    value: string
  ) {
    setDraft((prev) => ({
      ...prev,
      tiers: prev.tiers.map((tier) => {
        if (tier.id !== tierId) return tier;
        if (field === 'price' || field === 'capacity') {
          return { ...tier, [field]: Number(value) || 0 };
        }
        return { ...tier, [field]: value };
      }),
    }));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await onSave(draft);
  }

  return (
    <form onSubmit={handleSubmit} className="mt-6 space-y-6 sm:mt-8 sm:space-y-8">
      <section className="rounded-lg border border-white/10 bg-[#121215] p-4 sm:p-6">
        <h2 className="font-display text-lg font-semibold text-[#F4F4F0]">
          Party Overview
        </h2>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:mt-5 sm:grid-cols-2 sm:gap-5">
          <div>
            <label htmlFor="cfg-title" className="block text-xs font-medium text-[#D4D4D8]">
              Event Name
            </label>
            <input
              id="cfg-title"
              type="text"
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              className="mt-1.5 min-h-[44px] w-full rounded-md border border-white/15 bg-[#09090B] px-3 py-2 text-sm text-[#F4F4F0] focus:border-[#F59E0B] focus:outline-none sm:min-h-[42px]"
            />
          </div>

          <div>
            <label htmlFor="cfg-cap" className="block text-xs font-medium text-[#D4D4D8]">
              Total Venue Capacity
            </label>
            <input
              id="cfg-cap"
              type="number"
              min={10}
              max={10000}
              value={draft.totalCapacity}
              onChange={(e) =>
                setDraft({ ...draft, totalCapacity: Number(e.target.value) || 10 })
              }
              className="mt-1.5 min-h-[44px] w-full rounded-md border border-white/15 bg-[#09090B] px-3 py-2 font-mono text-sm text-[#F4F4F0] focus:border-[#F59E0B] focus:outline-none sm:min-h-[42px]"
            />
          </div>

          <div>
            <label htmlFor="cfg-date" className="block text-xs font-medium text-[#D4D4D8]">
              Date Label
            </label>
            <input
              id="cfg-date"
              type="text"
              value={draft.dateLabel}
              onChange={(e) => setDraft({ ...draft, dateLabel: e.target.value })}
              className="mt-1.5 min-h-[44px] w-full rounded-md border border-white/15 bg-[#09090B] px-3 py-2 text-sm text-[#F4F4F0] focus:border-[#F59E0B] focus:outline-none sm:min-h-[42px]"
            />
          </div>

          <div>
            <label htmlFor="cfg-time" className="block text-xs font-medium text-[#D4D4D8]">
              Time Window
            </label>
            <input
              id="cfg-time"
              type="text"
              value={draft.timeLabel}
              onChange={(e) => setDraft({ ...draft, timeLabel: e.target.value })}
              className="mt-1.5 min-h-[44px] w-full rounded-md border border-white/15 bg-[#09090B] px-3 py-2 text-sm text-[#F4F4F0] focus:border-[#F59E0B] focus:outline-none sm:min-h-[42px]"
            />
          </div>

          <div>
            <label htmlFor="cfg-venue" className="block text-xs font-medium text-[#D4D4D8]">
              Venue / Neighborhood
            </label>
            <input
              id="cfg-venue"
              type="text"
              value={draft.venueNeighborhood}
              onChange={(e) =>
                setDraft({ ...draft, venueNeighborhood: e.target.value })
              }
              className="mt-1.5 min-h-[44px] w-full rounded-md border border-white/15 bg-[#09090B] px-3 py-2 text-sm text-[#F4F4F0] focus:border-[#F59E0B] focus:outline-none sm:min-h-[42px]"
            />
          </div>

          <div>
            <label htmlFor="cfg-policy" className="block text-xs font-medium text-[#D4D4D8]">
              Entry Policy / Dress Code
            </label>
            <input
              id="cfg-policy"
              type="text"
              value={draft.entryPolicy}
              onChange={(e) => setDraft({ ...draft, entryPolicy: e.target.value })}
              className="mt-1.5 min-h-[44px] w-full rounded-md border border-white/15 bg-[#09090B] px-3 py-2 text-sm text-[#F4F4F0] focus:border-[#F59E0B] focus:outline-none sm:min-h-[42px]"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="cfg-sub" className="block text-xs font-medium text-[#D4D4D8]">
              Hero Tagline
            </label>
            <input
              id="cfg-sub"
              type="text"
              value={draft.subtitle}
              onChange={(e) => setDraft({ ...draft, subtitle: e.target.value })}
              className="mt-1.5 min-h-[44px] w-full rounded-md border border-white/15 bg-[#09090B] px-3 py-2 text-sm text-[#F4F4F0] focus:border-[#F59E0B] focus:outline-none sm:min-h-[42px]"
            />
          </div>
        </div>
      </section>

      <section className="rounded-lg border border-white/10 bg-[#121215] p-4 sm:p-6">
        <h2 className="font-display text-lg font-semibold text-[#F4F4F0]">
          Ticket Tiers &amp; Pricing
        </h2>
        <div
          className={`mt-4 grid grid-cols-1 gap-4 sm:mt-5 sm:gap-6 ${
            draft.tiers.length === 2 ? 'md:grid-cols-2' : 'md:grid-cols-3'
          }`}
        >
          {draft.tiers.map((tier) => (
            <div
              key={tier.id}
              className="space-y-4 rounded-md border border-white/10 bg-[#09090B] p-4"
            >
              <div>
                <label
                  htmlFor={`tier-name-${tier.id}`}
                  className="block text-xs text-[#A1A1AA]"
                >
                  Tier Name
                </label>
                <input
                  id={`tier-name-${tier.id}`}
                  type="text"
                  value={tier.name}
                  onChange={(e) => handleTierChange(tier.id, 'name', e.target.value)}
                  className="mt-1 min-h-[44px] w-full rounded border border-white/15 bg-[#121215] px-3 py-1.5 text-sm text-[#F4F4F0] focus:border-[#F59E0B] focus:outline-none sm:min-h-[40px]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor={`tier-price-${tier.id}`}
                    className="block text-xs text-[#A1A1AA]"
                  >
                    Price (ETB)
                  </label>
                  <input
                    id={`tier-price-${tier.id}`}
                    type="number"
                    min={0}
                    value={tier.price}
                    onChange={(e) => handleTierChange(tier.id, 'price', e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded border border-white/15 bg-[#121215] px-3 py-1.5 font-mono text-sm text-[#F4F4F0] focus:border-[#F59E0B] focus:outline-none sm:min-h-[40px]"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`tier-cap-${tier.id}`}
                    className="block text-xs text-[#A1A1AA]"
                  >
                    Allocation Cap
                  </label>
                  <input
                    id={`tier-cap-${tier.id}`}
                    type="number"
                    min={1}
                    value={tier.capacity}
                    onChange={(e) =>
                      handleTierChange(tier.id, 'capacity', e.target.value)
                    }
                    className="mt-1 min-h-[44px] w-full rounded border border-white/15 bg-[#121215] px-3 py-1.5 font-mono text-sm text-[#F4F4F0] focus:border-[#F59E0B] focus:outline-none sm:min-h-[40px]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor={`tier-desc-${tier.id}`}
                  className="block text-xs text-[#A1A1AA]"
                >
                  Description
                </label>
                <textarea
                  id={`tier-desc-${tier.id}`}
                  rows={2}
                  value={tier.description}
                  onChange={(e) =>
                    handleTierChange(tier.id, 'description', e.target.value)
                  }
                  className="mt-1 w-full rounded border border-white/15 bg-[#121215] px-3 py-2 text-sm text-[#F4F4F0] focus:border-[#F59E0B] focus:outline-none sm:py-1.5 sm:text-xs"
                />
              </div>
            </div>
          ))}
        </div>

        <div className="mt-6 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="min-h-[48px] w-full rounded-md bg-[#F59E0B] px-6 py-2.5 text-sm font-semibold text-[#09090B] hover:bg-[#FBBF24] disabled:opacity-60 sm:min-h-[44px] sm:w-auto cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Event Settings'}
          </button>
        </div>
      </section>
    </form>
  );
}
