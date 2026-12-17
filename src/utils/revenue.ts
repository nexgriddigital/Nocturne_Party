import type {
  EventConfig,
  RevenueProjection,
  TicketTier,
  TierProjection,
  WaitlistEntry,
} from '../types/event.ts';

export function calculateRevenueProjection(
  config: EventConfig,
  entries: WaitlistEntry[],
  overrides?: {
    conversionRatePct?: number;
    avgBarSpendPerGuest?: number;
    contingencyPct?: number;
  }
): RevenueProjection {
  const conversionPct = clampNumber(
    overrides?.conversionRatePct ?? config.conversionRatePct,
    0,
    100
  );
  const barSpendPerGuest = Math.max(
    0,
    overrides?.avgBarSpendPerGuest ?? config.avgBarSpendPerGuest
  );
  const contingencyPct = clampNumber(
    overrides?.contingencyPct ?? config.contingencyPct,
    0,
    100
  );

  const activeEntries = entries.filter((entry) => entry.status !== 'declined');

  const totalBaseExpenses = config.expenses.reduce(
    (sum, item) => sum + Math.max(0, Number(item.amount) || 0),
    0
  );
  const contingencyAmount = Math.round(totalBaseExpenses * (contingencyPct / 100));
  const totalBudgetWithContingency = totalBaseExpenses + contingencyAmount;

  let totalRequestedGuests = 0;
  let totalConfirmedGuests = 0;
  let confirmedTicketRevenue = 0;
  let projectedTicketRevenue = 0;
  let projectedPaidGuests = 0;

  const tierBreakdown: TierProjection[] = config.tiers.map((tier) => {
    const tierEntries = activeEntries.filter((e) => e.tierId === tier.id);
    const requestedGuests = tierEntries.reduce((s, e) => s + e.partySize, 0);
    const confirmedGuests = tierEntries
      .filter((e) => e.status === 'confirmed')
      .reduce((s, e) => s + e.partySize, 0);
    const unconfirmedGuests = Math.max(0, requestedGuests - confirmedGuests);

    // Confirmed guests count at 100%; pending/invited guests convert at conversionPct, capped at tier capacity
    const rawExpectedGuests =
      confirmedGuests + unconfirmedGuests * (conversionPct / 100);
    const tierCap = Math.max(0, tier.capacity);
    const tierProjectedPaid = Math.min(tierCap, Math.round(rawExpectedGuests));

    const tierRevenue = tierProjectedPaid * tier.price;
    const tierConfirmedRev = Math.min(tierCap, confirmedGuests) * tier.price;

    totalRequestedGuests += requestedGuests;
    totalConfirmedGuests += confirmedGuests;
    confirmedTicketRevenue += tierConfirmedRev;
    projectedTicketRevenue += tierRevenue;
    projectedPaidGuests += tierProjectedPaid;

    const demandFillPct =
      tierCap > 0 ? Math.min(100, Math.round((requestedGuests / tierCap) * 100)) : 0;

    return {
      tierId: tier.id,
      tierName: tier.name,
      price: tier.price,
      capacity: tierCap,
      requestedGuests,
      confirmedGuests,
      projectedPaidGuests: tierProjectedPaid,
      projectedTicketRevenue: tierRevenue,
      demandFillPct,
    };
  });

  const projectedBarRevenue = Math.round(projectedPaidGuests * barSpendPerGuest);
  const totalProjectedGrossRevenue = projectedTicketRevenue + projectedBarRevenue;
  const projectedNetProfit = totalProjectedGrossRevenue - totalBudgetWithContingency;

  const weightedAvgTicketPrice =
    projectedPaidGuests > 0
      ? projectedTicketRevenue / projectedPaidGuests
      : averageTierPrice(config.tiers);

  const revenuePerGuest = weightedAvgTicketPrice + barSpendPerGuest;
  const breakEvenGuests =
    revenuePerGuest > 0
      ? Math.ceil(totalBudgetWithContingency / revenuePerGuest)
      : 0;

  const capacityFillPct =
    config.totalCapacity > 0
      ? Math.min(100, Math.round((projectedPaidGuests / config.totalCapacity) * 100))
      : 0;

  const breakEvenProgressPct =
    breakEvenGuests > 0
      ? Math.min(100, Math.round((projectedPaidGuests / breakEvenGuests) * 100))
      : 100;

  const maxTierTicketRevenue = config.tiers.reduce(
    (sum, t) => sum + Math.max(0, t.capacity) * t.price,
    0
  );
  const totalTierCap = config.tiers.reduce((sum, t) => sum + Math.max(0, t.capacity), 0);
  const effectiveMaxGuests = Math.min(config.totalCapacity, totalTierCap || config.totalCapacity);
  const scaledTicketMax =
    totalTierCap > 0 && totalTierCap > config.totalCapacity
      ? Math.round(maxTierTicketRevenue * (config.totalCapacity / totalTierCap))
      : maxTierTicketRevenue;
  const maxCapacityGrossRevenue =
    scaledTicketMax + Math.round(effectiveMaxGuests * barSpendPerGuest);
  const maxCapacityNetProfit = maxCapacityGrossRevenue - totalBudgetWithContingency;

  const paidEntries = entries.filter((e) => e.depositStatus === 'paid');
  const paidDepositCount = paidEntries.length;
  const totalDepositsCollected = paidEntries.reduce(
    (sum, e) => sum + (Number.isFinite(e.depositAmount) ? Number(e.depositAmount) : 50),
    0
  );

  return {
    totalBaseExpenses,
    contingencyAmount,
    totalBudgetWithContingency,
    confirmedTicketRevenue,
    projectedTicketRevenue,
    projectedBarRevenue,
    totalProjectedGrossRevenue,
    projectedNetProfit,
    totalRequestedGuests,
    totalConfirmedGuests,
    projectedPaidGuests,
    weightedAvgTicketPrice,
    breakEvenGuests,
    breakEvenProgressPct,
    capacityFillPct,
    maxCapacityGrossRevenue,
    maxCapacityNetProfit,
    paidDepositCount,
    totalDepositsCollected,
    tierBreakdown,
  };
}

function averageTierPrice(tiers: TicketTier[]): number {
  if (tiers.length === 0) return 0;
  const sum = tiers.reduce((acc, t) => acc + t.price, 0);
  return sum / tiers.length;
}

function clampNumber(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

export function formatCurrency(amount: number): string {
  const rounded = Math.round(amount);
  const abs = Math.abs(rounded).toLocaleString('en-US');
  return rounded < 0 ? `-${abs} ETB` : `${abs} ETB`;
}

export function sanitizeCsvCell(value: string | number): string {
  const raw = String(value ?? '');
  const trimmedStart = raw.replace(/^[\t\r\n ]+/, '');
  const needsFormulaGuard = /^[=+\-@]/.test(trimmedStart);
  const safe = needsFormulaGuard ? `'${raw}` : raw;
  const escaped = safe.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function buildWaitlistCsv(
  entries: WaitlistEntry[],
  tiers: TicketTier[]
): string {
  const tierMap = new Map(tiers.map((t) => [t.id, t]));
  const headers = [
    'Name',
    'Email',
    'Contact',
    'Tier',
    'Party Size',
    'Est. Ticket Total (ETB)',
    'Deposit Status',
    'Deposit Paid (ETB)',
    'Status',
    'Referral',
    'Note',
    'Joined At',
  ];

  const rows = entries.map((entry) => {
    const tier = tierMap.get(entry.tierId);
    const tierName = tier?.name ?? entry.tierId;
    const estTotal = (tier?.price ?? 0) * entry.partySize;
    const depositStatus = entry.depositStatus ?? 'unpaid';
    const depositPaid = depositStatus === 'paid' ? entry.depositAmount ?? 50 : 0;
    return [
      sanitizeCsvCell(entry.name),
      sanitizeCsvCell(entry.email),
      sanitizeCsvCell(entry.handleOrPhone),
      sanitizeCsvCell(tierName),
      sanitizeCsvCell(entry.partySize),
      sanitizeCsvCell(estTotal),
      sanitizeCsvCell(depositStatus),
      sanitizeCsvCell(depositPaid),
      sanitizeCsvCell(entry.status),
      sanitizeCsvCell(entry.referralSource),
      sanitizeCsvCell(entry.note),
      sanitizeCsvCell(entry.createdAt),
    ].join(',');
  });

  return [headers.map((h) => sanitizeCsvCell(h)).join(','), ...rows].join('\n');
}
