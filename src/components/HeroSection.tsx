import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { PublicEventResponse } from '../types/event.ts';
import { assetUrl } from '../utils/api.ts';
import { formatCurrency } from '../utils/revenue.ts';

interface HeroSectionProps {
  event: PublicEventResponse;
}

export function HeroSection({ event }: HeroSectionProps) {
  const [flashImgFailed, setFlashImgFailed] = useState(false);
  const [crowdImgFailed, setCrowdImgFailed] = useState(false);

  const { config, demand } = event;
  const minPrice =
    config.tiers.length > 0
      ? Math.min(...config.tiers.map((t) => t.price))
      : 0;

  return (
    <section
      id="top"
      aria-labelledby="hero-heading"
      className="relative flex min-h-[calc(100dvh-69px)] flex-col justify-between overflow-hidden border-b border-white/10 bg-[var(--bg-canvas)]"
    >
      {/* Full-screen split dual-photo background layer */}
      <div
        className="pointer-events-none absolute inset-0 grid grid-cols-1 md:grid-cols-2"
        aria-hidden="true"
      >
        <div className="relative h-full w-full overflow-hidden bg-[var(--bg-surface)]">
          {!flashImgFailed ? (
            <img
              src={assetUrl('assets/aistudio/download__1__985c63e6.jpg')}
              alt=""
              loading="eager"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => setFlashImgFailed(true)}
              className="h-full w-full object-cover object-center grayscale contrast-115"
            />
          ) : (
            <div className="h-full w-full bg-gradient-to-br from-[#18181B] to-[#09090B]" />
          )}
        </div>

        <div className="relative hidden h-full w-full overflow-hidden bg-[var(--bg-surface)] md:block">
          {!crowdImgFailed ? (
            <img
              src={assetUrl('assets/aistudio/download_d0ff2b53.jpg')}
              alt=""
              loading="eager"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => setCrowdImgFailed(true)}
              className="h-full w-full object-cover object-center grayscale contrast-115"
            />
          ) : (
            <div className="h-full w-full bg-gradient-to-bl from-[#18181B] to-[#09090B]" />
          )}
        </div>

        {/* Soft seam blend + WCAG AA contrast scrim over bright flash/haze zones */}
        <div className="absolute inset-0 hidden bg-gradient-to-r from-[#09090B]/40 via-[#09090B]/60 to-transparent md:block" />
        <div className="absolute inset-0 bg-[#09090B]/66 md:bg-[#09090B]/62" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#09090B] via-[#09090B]/45 to-[#09090B]/80" />
      </div>

      {/* Foreground Hero Content */}
      <div className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-4 pt-9 pb-8 sm:px-6 sm:pt-14 sm:pb-12 lg:pt-20 lg:pb-16">
        <div className="max-w-2xl space-y-4 sm:space-y-6">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-[var(--text-secondary)]">
            <span>{config.dateLabel}</span>
            <span aria-hidden="true">·</span>
            <span>{config.venueNeighborhood}</span>
            <span aria-hidden="true">·</span>
            <span>{config.timeLabel}</span>
          </div>

          <h1
            id="hero-heading"
            className="font-display text-[clamp(2.15rem,8vw,4.35rem)] font-bold leading-[1.06] tracking-tight text-[var(--text-primary)] text-balance sm:leading-[1.03]"
          >
            {config.title}: Midnight Sound, Strictly Guestlist.
          </h1>

          <p className="max-w-xl text-[15px] leading-relaxed text-[var(--text-secondary)] sm:text-lg">
            {config.subtitle}
          </p>

          <p className="text-xs font-medium text-[var(--text-secondary)]">
            {config.entryPolicy}
          </p>

          <div className="flex flex-col items-stretch gap-3 pt-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
            <a
              href="#waitlist"
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-[var(--accent-primary)] px-6 py-3 text-sm font-semibold text-[#09090B] transition-colors duration-150 hover:bg-[var(--accent-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)] sm:min-h-[44px] whitespace-nowrap shrink-0"
            >
              <span>Reserve Your Spot</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </a>
            <a
              href="#tiers"
              className="inline-flex min-h-[46px] items-center justify-center rounded-md border border-white/25 bg-[#09090B]/70 px-5 py-3 text-sm font-medium text-[var(--text-primary)] backdrop-blur-sm transition-colors duration-150 hover:bg-[#09090B]/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)] sm:min-h-[44px] whitespace-nowrap shrink-0"
            >
              Explore Tiers
            </a>
          </div>
        </div>
      </div>

      {/* Full-width 4-column live demand strip anchored at bottom of full-screen hero */}
      <div className="relative z-10 border-t border-white/15 bg-[#09090B]/85 backdrop-blur-md">
        <div className="mx-auto grid max-w-6xl grid-cols-2 gap-x-5 gap-y-4 px-4 py-4 sm:grid-cols-4 sm:gap-6 sm:px-6 sm:py-6">
          <div>
            <p className="text-[11px] text-[var(--text-muted)] sm:text-xs">Waitlist Signups</p>
            <p
              data-testid="metric-signups"
              className="mt-0.5 font-mono text-xl font-semibold text-[var(--text-primary)] tabular-nums sm:mt-1 sm:text-2xl"
            >
              {demand.totalSignups}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-[var(--text-muted)] sm:text-xs">Guests Requested</p>
            <p
              data-testid="metric-requested-guests"
              className="mt-0.5 font-mono text-xl font-semibold text-[var(--text-primary)] tabular-nums sm:mt-1 sm:text-2xl"
            >
              {demand.totalRequestedGuests}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-[var(--text-muted)] sm:text-xs">Venue Capacity</p>
            <p className="mt-0.5 font-mono text-xl font-semibold text-[var(--text-primary)] tabular-nums sm:mt-1 sm:text-2xl">
              {config.totalCapacity}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-[var(--text-muted)] sm:text-xs">Starting Release</p>
            <p className="mt-0.5 font-mono text-xl font-semibold text-[var(--accent-primary)] tabular-nums sm:mt-1 sm:text-2xl">
              {formatCurrency(minPrice)}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
