import { useMemo, useState } from 'react';
import type { ExpenseItem, RevenueProjection } from '../types/event.ts';
import { formatCurrency } from '../utils/revenue.ts';

interface RevenueBreakdownChartProps {
  projection: RevenueProjection;
  expenses: ExpenseItem[];
  contingencyPct: number;
}

const CATEGORY_COLORS: Record<string, string> = {
  Venue: '#F59E0B',
  Production: '#38BDF8',
  Talent: '#A78BFA',
  Operations: '#94A3B8',
  Hospitality: '#22C55E',
  Marketing: '#FB7185',
};

export function RevenueBreakdownChart({
  projection,
  expenses,
  contingencyPct,
}: RevenueBreakdownChartProps) {
  const [hoveredTierId, setHoveredTierId] = useState<string | null>(null);

  const scaleMax = Math.max(
    projection.totalBudgetWithContingency,
    projection.maxCapacityGrossRevenue,
    projection.totalProjectedGrossRevenue,
    1
  );

  const budgetPct = Math.round((projection.totalBudgetWithContingency / scaleMax) * 100);
  const confirmedTicketPct = Math.round((projection.confirmedTicketRevenue / scaleMax) * 100);
  const unconfirmedTicketRev = Math.max(
    0,
    projection.projectedTicketRevenue - projection.confirmedTicketRevenue
  );
  const unconfirmedTicketPct = Math.round((unconfirmedTicketRev / scaleMax) * 100);
  const barPct = Math.round((projection.projectedBarRevenue / scaleMax) * 100);

  const categoryTotals = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of expenses) {
      map.set(item.category, (map.get(item.category) ?? 0) + item.amount);
    }
    const base = Math.max(1, projection.totalBaseExpenses);
    return Array.from(map.entries())
      .map(([category, amount]) => ({
        category,
        amount,
        pct: Math.round((amount / base) * 100),
        color: CATEGORY_COLORS[category] ?? '#71717A',
      }))
      .sort((a, b) => b.amount - a.amount);
  }, [expenses, projection.totalBaseExpenses]);

  const activeTier = projection.tierBreakdown.find((t) => t.tierId === hoveredTierId);

  return (
    <section
      aria-labelledby="revenue-chart-heading"
      className="rounded-lg border border-white/10 bg-[var(--bg-surface)] p-4 sm:p-6"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2
            id="revenue-chart-heading"
            className="font-display text-lg font-semibold text-[var(--text-primary)]"
          >
            Revenue vs. Budget &amp; Cost Mix
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Visual comparison of planned costs against locked tickets, expected waitlist
            conversions, and bar revenue.
          </p>
        </div>
        {activeTier && (
          <div
            role="status"
            className="rounded border border-white/15 bg-[var(--bg-canvas)] px-3 py-1.5 text-xs text-[var(--text-secondary)] tabular-nums"
          >
            <span className="font-semibold text-[var(--text-primary)]">
              {activeTier.tierName}:
            </span>{' '}
            {activeTier.projectedPaidGuests} est. guests ·{' '}
            <span className="font-mono text-[var(--accent-primary)]">
              {formatCurrency(activeTier.projectedTicketRevenue)}
            </span>
          </div>
        )}
      </div>

      <div className="mt-5 grid grid-cols-1 gap-7 sm:mt-6 sm:gap-8 lg:grid-cols-12">
        {/* Left: Budget vs. Revenue Stacked Comparison */}
        <div className="space-y-5 lg:col-span-7">
          <div>
            <div className="flex items-start justify-between gap-3 text-xs sm:items-center">
              <span className="font-medium text-[var(--text-secondary)]">
                Planned Budget (Base + {contingencyPct}% Buffer)
              </span>
              <span className="shrink-0 font-mono font-semibold text-[var(--text-primary)] tabular-nums">
                {formatCurrency(projection.totalBudgetWithContingency)}
              </span>
            </div>
            <div
              className="mt-2 h-4 w-full overflow-hidden rounded bg-white/10"
              role="img"
              aria-label={`Planned budget is ${formatCurrency(projection.totalBudgetWithContingency)}`}
            >
              <div
                className="h-full rounded bg-[#EF4444]/85 transition-all duration-300"
                style={{ width: `${budgetPct}%` }}
              />
            </div>
          </div>

          <div>
            <div className="flex items-start justify-between gap-3 text-xs sm:items-center">
              <span className="font-medium text-[var(--text-secondary)]">
                Projected Gross Revenue (Current Waitlist)
              </span>
              <span className="shrink-0 font-mono font-semibold text-[var(--accent-primary)] tabular-nums">
                {formatCurrency(projection.totalProjectedGrossRevenue)}
              </span>
            </div>
            <div
              className="mt-2 flex h-4 w-full overflow-hidden rounded bg-white/10"
              role="img"
              aria-label={`Projected revenue is ${formatCurrency(projection.totalProjectedGrossRevenue)}: ${formatCurrency(projection.confirmedTicketRevenue)} confirmed tickets, ${formatCurrency(unconfirmedTicketRev)} pending tickets, ${formatCurrency(projection.projectedBarRevenue)} bar`}
            >
              <div
                title={`Confirmed Tickets: ${formatCurrency(projection.confirmedTicketRevenue)}`}
                className="h-full bg-[#22C55E] transition-all duration-300"
                style={{ width: `${confirmedTicketPct}%` }}
              />
              <div
                title={`Pending/Invited Tickets: ${formatCurrency(unconfirmedTicketRev)}`}
                className="h-full bg-[#F59E0B] transition-all duration-300"
                style={{ width: `${unconfirmedTicketPct}%` }}
              />
              <div
                title={`Estimated Bar Spend: ${formatCurrency(projection.projectedBarRevenue)}`}
                className="h-full bg-[#38BDF8] transition-all duration-300"
                style={{ width: `${barPct}%` }}
              />
            </div>

            {/* Accessible Legend */}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[var(--text-muted)] tabular-nums sm:gap-x-5">
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-xs bg-[#22C55E]" aria-hidden="true" />
                <span>
                  Confirmed ({formatCurrency(projection.confirmedTicketRevenue)})
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-xs bg-[#F59E0B]" aria-hidden="true" />
                <span>
                  Waitlist Pipeline ({formatCurrency(unconfirmedTicketRev)})
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-xs bg-[#38BDF8]" aria-hidden="true" />
                <span>Bar Est. ({formatCurrency(projection.projectedBarRevenue)})</span>
              </div>
            </div>
          </div>

          {/* Interactive Tier Mix Controls */}
          <div className="border-t border-white/10 pt-4">
            <p className="text-xs font-medium text-[var(--text-muted)]">
              Tier Revenue Contribution (tap or focus a tier for exact numbers)
            </p>
            <div
              className={`mt-2.5 grid grid-cols-1 gap-2 ${
                projection.tierBreakdown.length === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-3'
              }`}
            >
              {projection.tierBreakdown.map((tier) => (
                <button
                  key={tier.tierId}
                  type="button"
                  onClick={() =>
                    setHoveredTierId((prev) => (prev === tier.tierId ? null : tier.tierId))
                  }
                  onMouseEnter={() => setHoveredTierId(tier.tierId)}
                  onMouseLeave={() => setHoveredTierId(null)}
                  onFocus={() => setHoveredTierId(tier.tierId)}
                  onBlur={() => setHoveredTierId(null)}
                  className={`flex min-h-[44px] items-center justify-between gap-2 rounded-md border bg-[var(--bg-canvas)] px-3 py-2 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)] cursor-pointer ${
                    hoveredTierId === tier.tierId
                      ? 'border-[#F59E0B]/70'
                      : 'border-white/10 hover:border-[#F59E0B]/60'
                  }`}
                >
                  <span className="truncate font-medium text-[var(--text-primary)]">
                    {tier.tierName}
                  </span>
                  <span className="shrink-0 font-mono font-semibold text-[var(--accent-primary)] tabular-nums">
                    {formatCurrency(tier.projectedTicketRevenue)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Cost Mix by Category */}
        <div className="border-t border-white/10 pt-5 lg:col-span-5 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8">
          <p className="text-xs font-medium text-[var(--text-secondary)]">
            Base Expense Breakdown ({formatCurrency(projection.totalBaseExpenses)})
          </p>

          <div
            className="mt-3 flex h-3.5 w-full overflow-hidden rounded bg-white/10"
            role="img"
            aria-label="Expense breakdown across categories"
          >
            {categoryTotals.map((cat) => (
              <div
                key={cat.category}
                title={`${cat.category}: ${formatCurrency(cat.amount)} (${cat.pct}%)`}
                style={{ width: `${cat.pct}%`, backgroundColor: cat.color }}
                className="h-full transition-all duration-300"
              />
            ))}
          </div>

          <ul className="mt-4 space-y-2.5 text-xs tabular-nums">
            {categoryTotals.map((cat) => (
              <li
                key={cat.category}
                className="flex items-center justify-between gap-3 text-[var(--text-secondary)]"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-xs"
                    style={{ backgroundColor: cat.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate">{cat.category}</span>
                </span>
                <span className="shrink-0 font-mono text-[var(--text-primary)]">
                  {formatCurrency(cat.amount)}{' '}
                  <span className="text-[var(--text-muted)]">({cat.pct}%)</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
