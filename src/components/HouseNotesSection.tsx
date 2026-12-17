export function HouseNotesSection() {
  return (
    <footer className="bg-[#09090B]">
      <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-8 text-xs text-[#71717A] sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p className="font-display text-sm font-semibold text-[#F4F4F0]">NOCTURNE</p>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <a href="#top" className="inline-flex min-h-[36px] items-center hover:text-[#F4F4F0]">
            Overview
          </a>
          <a href="#waitlist" className="inline-flex min-h-[36px] items-center hover:text-[#F4F4F0]">
            Waitlist
          </a>
          <span className="inline-flex min-h-[36px] items-center">
            21+ Entry · Strictly Guestlist
          </span>
        </div>
      </div>
    </footer>
  );
}
