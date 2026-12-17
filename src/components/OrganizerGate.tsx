import { useEffect, useState, type FormEvent } from 'react';
import { Lock } from 'lucide-react';
import { apiUrl } from '../utils/api.ts';
import { PageBackdrop } from './PageBackdrop.tsx';

interface OrganizerGateProps {
  onAuthenticated: (token: string) => void;
  onCancel: () => void;
}

export function OrganizerGate({ onAuthenticated, onCancel }: OrganizerGateProps) {
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [claimed, setClaimed] = useState(true);
  const [configuredByEnv, setConfiguredByEnv] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch(apiUrl('/api/organizer/auth-status'))
      .then((res) => res.json())
      .then((data: { claimed: boolean; configuredByEnv: boolean }) => {
        if (!active) return;
        setClaimed(Boolean(data.claimed));
        setConfiguredByEnv(Boolean(data.configuredByEnv));
      })
      .catch(() => {
        if (active) setError('Unable to check organizer status.');
      })
      .finally(() => {
        if (active) setLoadingStatus(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!claimed && !configuredByEnv) {
      if (passcode.trim().length < 6) {
        setError('Passcode must be at least 6 characters.');
        return;
      }
      if (passcode.trim() !== confirmPasscode.trim()) {
        setError('Passcodes do not match.');
        return;
      }
    } else if (!passcode.trim()) {
      setError('Please enter your organizer passcode.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint =
        !claimed && !configuredByEnv
          ? apiUrl('/api/organizer/claim')
          : apiUrl('/api/organizer/login');
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcode.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Authentication failed.');
        return;
      }
      onAuthenticated(data.token);
    } catch {
      setError('Network error while authenticating.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="relative flex min-h-[calc(100dvh-69px)] items-center overflow-hidden px-4 py-12 sm:px-6 lg:py-24">
      <PageBackdrop variant="spotlights" scrimClassName="bg-[#09090B]/74" />
      <div className="relative z-10 mx-auto w-full max-w-lg rounded-lg border border-white/15 bg-[#121215]/90 p-5 backdrop-blur-md sm:p-8">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-white/10 bg-[#09090B]">
            <Lock className="h-5 w-5 text-[#F59E0B]" aria-hidden="true" />
          </div>
          <div>
            <h1 className="font-display text-lg font-bold text-[#F4F4F0] sm:text-xl">
              {loadingStatus
                ? 'Organizer Planner'
                : !claimed && !configuredByEnv
                  ? 'Set Organizer Passcode'
                  : 'Organizer Sign-In'}
            </h1>
            <p className="text-xs text-[#A1A1AA]">
              Revenue projections, party budget, and guestlist controls
            </p>
          </div>
        </div>

        {loadingStatus ? (
          <div className="mt-6 space-y-3" aria-busy="true">
            <div className="h-11 animate-pulse rounded bg-white/5" />
            <div className="h-11 animate-pulse rounded bg-white/5" />
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {!claimed && !configuredByEnv && (
              <p className="text-sm leading-relaxed text-[#D4D4D8]">
                First-time setup: choose a shared passcode for you and your co-hosts
                to unlock the Revenue Planner and protect guest emails.
              </p>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-md border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200"
              >
                {error}
              </div>
            )}

            <div>
              <label
                htmlFor="org-passcode"
                className="block text-xs font-medium text-[#D4D4D8]"
              >
                {!claimed && !configuredByEnv
                  ? 'Create Passcode (min 6 characters)'
                  : 'Organizer Passcode'}
              </label>
              <input
                id="org-passcode"
                type="password"
                autoComplete={!claimed && !configuredByEnv ? 'new-password' : 'current-password'}
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Enter passcode"
                className="mt-1.5 min-h-[44px] w-full rounded-md border border-white/15 bg-[#09090B] px-3.5 py-2 text-sm text-[#F4F4F0] placeholder-[#52525B] focus:border-[#F59E0B] focus:outline-none"
              />
            </div>

            {!claimed && !configuredByEnv && (
              <div>
                <label
                  htmlFor="org-passcode-confirm"
                  className="block text-xs font-medium text-[#D4D4D8]"
                >
                  Confirm Passcode
                </label>
                <input
                  id="org-passcode-confirm"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  placeholder="Re-enter passcode"
                  className="mt-1.5 min-h-[44px] w-full rounded-md border border-white/15 bg-[#09090B] px-3.5 py-2 text-sm text-[#F4F4F0] placeholder-[#52525B] focus:border-[#F59E0B] focus:outline-none"
                />
              </div>
            )}

            <div className="flex flex-col-reverse gap-2.5 pt-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
              <button
                type="button"
                onClick={onCancel}
                className="min-h-[44px] w-full rounded-md border border-white/15 bg-transparent px-4 py-2 text-sm font-medium text-[#D4D4D8] hover:bg-white/5 sm:w-auto cursor-pointer"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[46px] w-full rounded-md bg-[#F59E0B] px-5 py-2 text-sm font-semibold text-[#09090B] transition-colors hover:bg-[#FBBF24] disabled:opacity-60 sm:min-h-[44px] sm:w-auto cursor-pointer"
              >
                {submitting
                  ? 'Verifying...'
                  : !claimed && !configuredByEnv
                    ? 'Set Passcode & Open'
                    : 'Unlock Planner'}
              </button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
