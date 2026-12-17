interface TopBarProps {
  title: string;
  viewMode: 'public' | 'organizer';
  onToggleView: (mode: 'public' | 'organizer') => void;
}

export function TopBar({ title, viewMode, onToggleView }: TopBarProps) {
  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-[#09090B]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:gap-8 sm:px-6 sm:py-4">
        <a
          href="#top"
          onClick={(e) => {
            if (viewMode === 'organizer') {
              e.preventDefault();
              onToggleView('public');
            }
          }}
          className="font-display max-w-[170px] truncate text-base font-bold tracking-tight text-[#F4F4F0] whitespace-nowrap sm:max-w-none sm:shrink-0 sm:text-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#F59E0B]"
        >
          {title}
        </a>

        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-[#A1A1AA]"
        >
          {viewMode === 'public' ? (
            <>
              <a
                href="#the-night"
                className="transition-colors hover:text-[#F4F4F0] whitespace-nowrap shrink-0"
              >
                The Night
              </a>
              <a
                href="#tiers"
                className="transition-colors hover:text-[#F4F4F0] whitespace-nowrap shrink-0"
              >
                Ticket Tiers
              </a>
              <a
                href="#waitlist"
                className="transition-colors hover:text-[#F4F4F0] whitespace-nowrap shrink-0"
              >
                Join Waitlist
              </a>
              <a
                href="#faq"
                className="transition-colors hover:text-[#F4F4F0] whitespace-nowrap shrink-0"
              >
                House Notes
              </a>
            </>
          ) : (
            <>
              <span className="text-[#F4F4F0] whitespace-nowrap shrink-0">
                Organizer Workspace
              </span>
              <span className="text-[#52525B] whitespace-nowrap shrink-0" aria-hidden="true">
                /
              </span>
              <span className="whitespace-nowrap shrink-0">
                Revenue &amp; Waitlist Planner
              </span>
            </>
          )}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => onToggleView(viewMode === 'public' ? 'organizer' : 'public')}
            className="min-h-[44px] rounded-md bg-[#F59E0B] px-3.5 py-2 text-xs font-semibold text-[#09090B] transition-colors hover:bg-[#FBBF24] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] sm:min-h-[40px] sm:px-4 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {viewMode === 'public' ? 'Organizer Planner' : 'Back to Event Page'}
          </button>
        </div>
      </div>
    </header>
  );
}
