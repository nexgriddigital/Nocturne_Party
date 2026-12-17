import { useEffect, useState } from 'react';

interface IntroLoaderProps {
  onComplete: () => void;
}

export function IntroLoader({ onComplete }: IntroLoaderProps) {
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      onComplete();
      return;
    }

    const exitTimer = window.setTimeout(() => {
      setExiting(true);
    }, 1350);

    const doneTimer = window.setTimeout(() => {
      onComplete();
    }, 1800);

    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
    };
  }, [onComplete]);

  return (
    <div
      aria-hidden="true"
      data-testid="intro-loader"
      className={`fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-[#09090B] transition-opacity duration-[450ms] ease-[cubic-bezier(0.16,1,0.3,1)] ${
        exiting ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <div
        className={`transition-transform duration-[450ms] ease-[cubic-bezier(0.16,1,0.3,1)] ${
          exiting ? 'scale-90' : 'scale-100'
        }`}
      >
        <div className="nocturne-n-stage relative h-[clamp(88px,14vw,136px)] w-[clamp(88px,14vw,136px)]">
        {/* Left vertical pillar coming from left side of screen */}
        <div className="nocturne-n-left absolute inset-0">
          <svg
            viewBox="0 0 100 100"
            className="h-full w-full"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <rect x="14" y="12" width="16" height="76" fill="#F4F4F0" />
          </svg>
        </div>

        {/* Right vertical pillar coming from right side of screen */}
        <div className="nocturne-n-right absolute inset-0">
          <svg
            viewBox="0 0 100 100"
            className="h-full w-full"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <rect x="70" y="12" width="16" height="76" fill="#F4F4F0" />
          </svg>
        </div>

        {/* Diagonal crossbar sweeping in across the screen */}
        <div className="nocturne-n-diag absolute inset-0">
          <svg
            viewBox="0 0 100 100"
            className="h-full w-full"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <polygon points="14,12 30,12 86,88 70,88" fill="#F59E0B" />
          </svg>
        </div>
        </div>
      </div>
    </div>
  );
}
