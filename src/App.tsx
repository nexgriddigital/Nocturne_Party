import { useCallback, useEffect, useState } from 'react';
import { HeroSection } from './components/HeroSection.tsx';
import { HouseNotesSection } from './components/HouseNotesSection.tsx';
import { IntroLoader } from './components/IntroLoader.tsx';
import {
  OrganizerDashboard,
  type OrganizerTab,
} from './components/OrganizerDashboard.tsx';
import { OrganizerGate } from './components/OrganizerGate.tsx';
import { TierShowcase } from './components/TierShowcase.tsx';
import { TopBar } from './components/TopBar.tsx';
import { WaitlistForm } from './components/WaitlistForm.tsx';
import type { PublicEventResponse } from './types/event.ts';
import { apiUrl, hasExternalApiBase } from './utils/api.ts';

function parseHashRoute(): {
  viewMode: 'public' | 'organizer';
  organizerTab: OrganizerTab;
} {
  const hash = window.location.hash;
  if (hash.startsWith('#organizer')) {
    if (hash === '#organizer/guests') {
      return { viewMode: 'organizer', organizerTab: 'guests' };
    }
    if (hash === '#organizer/settings') {
      return { viewMode: 'organizer', organizerTab: 'settings' };
    }
    return { viewMode: 'organizer', organizerTab: 'revenue' };
  }
  return { viewMode: 'public', organizerTab: 'revenue' };
}

export default function App() {
  const initialRoute = parseHashRoute();
  const [viewMode, setViewMode] = useState<'public' | 'organizer'>(
    initialRoute.viewMode
  );
  const [organizerTab, setOrganizerTab] = useState<OrganizerTab>(
    initialRoute.organizerTab
  );
  const [organizerToken, setOrganizerToken] = useState<string | null>(null);
  const [eventData, setEventData] = useState<PublicEventResponse | null>(null);
  const [selectedTierId, setSelectedTierId] = useState<string>('general-entry');
  const [initialDepositTxRef] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('deposit_tx') || params.get('tx_ref') || params.get('txRef');
  });
  const [loading, setLoading] = useState(true);
  const [showIntro, setShowIntro] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const handleIntroComplete = useCallback(() => setShowIntro(false), []);

  const loadPublicEvent = useCallback(async () => {
    try {
      const res = await fetch(apiUrl('/api/event'));
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setError(
          hasExternalApiBase()
            ? 'The configured backend API did not return event data. Verify VITE_API_BASE_URL and server status.'
            : 'This static GitHub Pages site needs a connected Node.js backend. Deploy the full-stack server (Cloud Run / Render / Docker) or set VITE_API_BASE_URL in repository variables.'
        );
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to load event details.');
        return;
      }
      const typed = data as PublicEventResponse;
      setEventData(typed);
      setSelectedTierId((prev) =>
        typed.config.tiers.some((t) => t.id === prev)
          ? prev
          : typed.config.tiers[0]?.id ?? ''
      );
      setError(null);
    } catch {
      setError('Unable to reach server. Please refresh.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPublicEvent();
  }, [loadPublicEvent]);

  useEffect(() => {
    const onHashChange = () => {
      const next = parseHashRoute();
      setViewMode(next.viewMode);
      setOrganizerTab(next.organizerTab);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  function handleToggleView(mode: 'public' | 'organizer') {
    setViewMode(mode);
    if (mode === 'organizer') {
      window.location.hash =
        organizerTab === 'revenue' ? '#organizer' : `#organizer/${organizerTab}`;
    } else {
      window.location.hash = '#top';
    }
  }

  function handleOrganizerTabChange(tab: OrganizerTab) {
    setOrganizerTab(tab);
    window.location.hash = tab === 'revenue' ? '#organizer' : `#organizer/${tab}`;
  }

  function handleSelectTier(tierId: string) {
    setSelectedTierId(tierId);
    const el = document.getElementById('waitlist');
    el?.scrollIntoView({ behavior: 'smooth' });
  }

  return (
    <div className="min-h-screen overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {showIntro && <IntroLoader onComplete={handleIntroComplete} />}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-[var(--accent-primary)] focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-[#09090B]"
      >
        Skip to main content
      </a>

      <TopBar
        title={eventData?.config.title ?? 'NOCTURNE'}
        viewMode={viewMode}
        onToggleView={handleToggleView}
      />

      {loading ? (
        <main
          id="main-content"
          className="mx-auto max-w-6xl px-4 py-14 sm:px-6"
          aria-busy="true"
        >
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <div className="h-72 animate-pulse rounded-lg bg-[var(--bg-surface)] lg:col-span-5" />
            <div className="h-72 animate-pulse rounded-lg bg-[var(--bg-surface)] lg:col-span-7" />
          </div>
        </main>
      ) : error || !eventData ? (
        <main id="main-content" className="mx-auto max-w-2xl px-4 py-20 text-center">
          <p role="alert" className="text-sm text-red-300">
            {error || 'Event data unavailable.'}
          </p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void loadPublicEvent();
            }}
            className="mt-4 min-h-[44px] rounded-md bg-[var(--accent-primary)] px-5 py-2 text-sm font-semibold text-[#09090B] cursor-pointer"
          >
            Retry
          </button>
        </main>
      ) : viewMode === 'organizer' ? (
        <div id="main-content">
          {organizerToken ? (
            <OrganizerDashboard
              token={organizerToken}
              activeTab={organizerTab}
              onTabChange={handleOrganizerTabChange}
              onSessionExpired={() => setOrganizerToken(null)}
              onEventUpdated={loadPublicEvent}
            />
          ) : (
            <OrganizerGate
              onAuthenticated={(tok) => setOrganizerToken(tok)}
              onCancel={() => handleToggleView('public')}
            />
          )}
        </div>
      ) : (
        <main id="main-content">
          <HeroSection event={eventData} />
          <TierShowcase
            event={eventData}
            selectedTierId={selectedTierId}
            onSelectTier={handleSelectTier}
          />
          <WaitlistForm
            tiers={eventData.config.tiers}
            selectedTierId={selectedTierId}
            onTierChange={setSelectedTierId}
            onSignupComplete={loadPublicEvent}
            initialDepositTxRef={initialDepositTxRef}
          />
          <HouseNotesSection />
        </main>
      )}
    </div>
  );
}
