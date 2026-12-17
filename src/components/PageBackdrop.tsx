import { useState } from 'react';
import { assetUrl } from '../utils/api.ts';

interface PageBackdropProps {
  variant: 'stage' | 'spotlights' | 'split';
  scrimClassName?: string;
}

const STAGE_SRC = assetUrl('assets/aistudio/download__3__6ff52719.jpg');
const SPOTLIGHTS_SRC = assetUrl('assets/aistudio/download__2__ad0bb4cf.jpg');

export function PageBackdrop({
  variant,
  scrimClassName = 'bg-[#09090B]/72',
}: PageBackdropProps) {
  const [stageError, setStageError] = useState(false);
  const [spotlightsError, setSpotlightsError] = useState(false);

  return (
    <div
      className="pointer-events-none absolute inset-0 overflow-hidden bg-[#09090B]"
      aria-hidden="true"
    >
      {variant === 'split' ? (
        <div className="grid h-full w-full grid-cols-1 md:grid-cols-2">
          <div className="relative h-full w-full overflow-hidden">
            {!stageError ? (
              <img
                src={STAGE_SRC}
                alt=""
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setStageError(true)}
                className="h-full w-full object-cover object-center grayscale contrast-115 opacity-55"
              />
            ) : (
              <div className="h-full w-full bg-gradient-to-br from-[#18181B] to-[#09090B]" />
            )}
          </div>
          <div className="relative hidden h-full w-full overflow-hidden md:block">
            {!spotlightsError ? (
              <img
                src={SPOTLIGHTS_SRC}
                alt=""
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setSpotlightsError(true)}
                className="h-full w-full object-cover object-[center_42%] grayscale contrast-115 opacity-55"
              />
            ) : (
              <div className="h-full w-full bg-gradient-to-bl from-[#18181B] to-[#09090B]" />
            )}
          </div>
        </div>
      ) : variant === 'stage' ? (
        !stageError ? (
          <img
            src={STAGE_SRC}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setStageError(true)}
            className="h-full w-full object-cover object-center grayscale contrast-115 opacity-60"
          />
        ) : (
          <div className="h-full w-full bg-gradient-to-b from-[#18181B] to-[#09090B]" />
        )
      ) : !spotlightsError ? (
        <img
          src={SPOTLIGHTS_SRC}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setSpotlightsError(true)}
          className="h-full w-full object-cover object-[center_42%] grayscale contrast-115 opacity-60"
        />
      ) : (
        <div className="h-full w-full bg-gradient-to-b from-[#18181B] to-[#09090B]" />
      )}

      <div className={`absolute inset-0 ${scrimClassName}`} />
      <div className="absolute inset-0 bg-gradient-to-b from-[#09090B]/90 via-transparent to-[#09090B]/95" />
    </div>
  );
}
