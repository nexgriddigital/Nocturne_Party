export type WaitlistStatus = 'pending' | 'invited' | 'confirmed' | 'declined';
export type DepositStatus = 'unpaid' | 'pending' | 'paid' | 'failed';

export interface TicketTier {
  id: string;
  name: string;
  price: number;
  capacity: number;
  description: string;
  perks: string[];
}

export interface ExpenseItem {
  id: string;
  category: string;
  label: string;
  amount: number;
}

export interface EventConfig {
  title: string;
  subtitle: string;
  dateLabel: string;
  timeLabel: string;
  venueNeighborhood: string;
  entryPolicy: string;
  totalCapacity: number;
  conversionRatePct: number;
  avgBarSpendPerGuest: number;
  contingencyPct: number;
  tiers: TicketTier[];
  expenses: ExpenseItem[];
}

export interface WaitlistEntry {
  id: string;
  name: string;
  email: string;
  handleOrPhone: string;
  tierId: string;
  partySize: number;
  referralSource: string;
  note: string;
  status: WaitlistStatus;
  depositStatus?: DepositStatus;
  depositAmount?: number;
  depositTxRef?: string;
  depositPaidAt?: string;
  depositChannel?: string;
  depositReceipt?: string;
  depositGatewayRef?: string;
  createdAt: string;
}

export interface TierDemandSummary {
  tierId: string;
  signups: number;
  requestedGuests: number;
  confirmedGuests: number;
}

export interface PublicEventResponse {
  config: {
    title: string;
    subtitle: string;
    dateLabel: string;
    timeLabel: string;
    venueNeighborhood: string;
    entryPolicy: string;
    totalCapacity: number;
    tiers: TicketTier[];
  };
  demand: {
    totalSignups: number;
    totalRequestedGuests: number;
    byTier: Record<string, TierDemandSummary>;
  };
}

export interface TierProjection {
  tierId: string;
  tierName: string;
  price: number;
  capacity: number;
  requestedGuests: number;
  confirmedGuests: number;
  projectedPaidGuests: number;
  projectedTicketRevenue: number;
  demandFillPct: number;
}

export interface RevenueProjection {
  totalBaseExpenses: number;
  contingencyAmount: number;
  totalBudgetWithContingency: number;
  confirmedTicketRevenue: number;
  projectedTicketRevenue: number;
  projectedBarRevenue: number;
  totalProjectedGrossRevenue: number;
  projectedNetProfit: number;
  totalRequestedGuests: number;
  totalConfirmedGuests: number;
  projectedPaidGuests: number;
  weightedAvgTicketPrice: number;
  breakEvenGuests: number;
  breakEvenProgressPct: number;
  capacityFillPct: number;
  maxCapacityGrossRevenue: number;
  maxCapacityNetProfit: number;
  paidDepositCount: number;
  totalDepositsCollected: number;
  tierBreakdown: TierProjection[];
}
