import type { PublicEventResponse } from '../types/event.ts';
import { formatCurrency } from '../utils/revenue.ts';
import { PageBackdrop } from './PageBackdrop.tsx';

interface TierShowcaseProps {
  event: PublicEventResponse;
  selectedTierId: string;
  onSelectTier: (tierId: string) => void;
}

export function TierShowcase({
  event,
  selectedTierId,
  onSelectTier,
}: TierShowcaseProps) {
  const { config, demand } = event;

  return (
    <>
      <section id="the-night" className="relative overflow-hidden border-b border-white/10">
        <PageBackdrop variant="stage" scrimClassName="bg-[#09090B]/74" />
        <div className="relative z-10 mx-auto max-w-6xl px-4 py-11 sm:px-6 sm:py-14 lg:py-16">
          <div className="max-w-2xl">
            <p className="text-xs font-medium text-[#F59E0B]">The Format</p>
            <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-[#F4F4F0] sm:text-3xl text-balance">
              Built around sound, room flow, and zero overcrowded queues.
            </h2>
          </div>

          <div className="mt-8 grid grid-cols-1 divide-y divide-white/10 border-t border-white/10 pt-6 sm:mt-10 sm:pt-8 md:grid-cols-3 md:gap-8 md:divide-y-0">
            <div className="space-y-2 pb-5 md:pb-0">
              <h3 className="font-display text-lg font-semibold text-[#F4F4F0]">
                01. Waitlist Allocation
              </h3>
              <p className="text-sm leading-relaxed text-[#A1A1AA]">
                Register your group size and preferred tier first. Invites release in
                waves so friends arrive together without door guesswork.
              </p>
            </div>
            <div className="space-y-2 py-5 md:py-0">
              <h3 className="font-display text-lg font-semibold text-[#F4F4F0]">
                02. Sound &amp; Lighting
              </h3>
              <p className="text-sm leading-relaxed text-[#A1A1AA]">
                Tuned warehouse bass array, monochrome strobe rigging, and an open-air
                rooftop lounge for breathing room between sets.
              </p>
            </div>
            <div className="space-y-2 pt-5 md:pt-0">
              <h3 className="font-display text-lg font-semibold text-[#F4F4F0]">
                03. Transparent Capacity
              </h3>
              <p className="text-sm leading-relaxed text-[#A1A1AA]">
                Every release wave is capped at {config.totalCapacity} total guests.
                Exact warehouse address drops to confirmed guests 24 hours out.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section id="tiers" className="relative overflow-hidden border-b border-white/10">
        <PageBackdrop variant="spotlights" scrimClassName="bg-[#09090B]/76" />
        <div className="relative z-10 mx-auto max-w-6xl px-4 py-11 sm:px-6 sm:py-14 lg:py-16">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-medium text-[#F59E0B]">Ticket Releases</p>
              <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-[#F4F4F0] sm:text-3xl">
                Choose your preferred tier
              </h2>
            </div>
            <p className="text-sm text-[#A1A1AA]">
              50 ETB Birr Gate deposit locks your spot—remaining balance due on invite.
            </p>
          </div>

          <div
            className={`mt-7 grid grid-cols-1 gap-5 sm:mt-8 sm:gap-6 ${
              config.tiers.length === 2
                ? 'md:grid-cols-2'
                : config.tiers.length === 1
                  ? 'max-w-xl'
                  : 'md:grid-cols-3'
            }`}
          >
            {config.tiers.map((tier) => {
              const tierDemand = demand.byTier[tier.id];
              const requested = tierDemand?.requestedGuests ?? 0;
              const fillPct =
                tier.capacity > 0
                  ? Math.min(100, Math.round((requested / tier.capacity) * 100))
                  : 0;
              const isSelected = selectedTierId === tier.id;

              return (
                <div
                  key={tier.id}
                  className={`flex flex-col justify-between rounded-lg border bg-[#121215]/90 p-5 backdrop-blur-md transition-colors sm:p-6 ${
                    isSelected ? 'border-[#F59E0B]' : 'border-white/15'
                  }`}
                >
                  <div>
                    <div className="flex items-baseline justify-between gap-3">
                      <h3 className="min-w-0 font-display text-lg font-semibold text-[#F4F4F0] sm:text-xl">
                        {tier.name}
                      </h3>
                      <span className="shrink-0 font-mono text-lg font-semibold text-[#F4F4F0] tabular-nums whitespace-nowrap sm:text-xl">
                        {formatCurrency(tier.price)}
                      </span>
                    </div>

                    <div className="mt-2 flex items-center gap-2 text-xs text-[#A1A1AA] tabular-nums">
                      <span>{tier.capacity} cap</span>
                      <span aria-hidden="true">·</span>
                      <span>{requested} requested</span>
                    </div>

                    <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full bg-[#F59E0B] transition-all duration-300"
                        style={{ width: `${fillPct}%` }}
                      />
                    </div>

                    <p className="mt-4 text-sm leading-relaxed text-[#D4D4D8]">
                      {tier.description}
                    </p>

                    <ul className="mt-5 space-y-2 border-t border-white/10 pt-4 text-sm text-[#A1A1AA]">
                      {tier.perks.map((perk) => (
                        <li key={perk} className="flex items-start gap-2">
                          <span className="text-[#F59E0B]" aria-hidden="true">
                            —
                          </span>
                          <span>{perk}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <button
                    type="button"
                    onClick={() => onSelectTier(tier.id)}
                    className={`mt-6 min-h-[46px] w-full truncate rounded-md px-4 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] sm:min-h-[44px] cursor-pointer ${
                      isSelected
                        ? 'bg-[#F59E0B] text-[#09090B] hover:bg-[#FBBF24]'
                        : 'border border-white/15 bg-white/5 text-[#F4F4F0] hover:bg-white/10'
                    }`}
                  >
                    {isSelected ? `Selected: ${tier.name}` : `Request ${tier.name}`}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </>
  );
}
