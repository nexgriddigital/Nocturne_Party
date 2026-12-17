import { PageBackdrop } from './PageBackdrop.tsx';

export function HouseNotesSection() {
  return (
    <>
      <section id="faq" className="relative overflow-hidden border-b border-white/10">
        <PageBackdrop variant="spotlights" scrimClassName="bg-[#09090B]/80" />
        <div className="relative z-10 mx-auto max-w-6xl px-4 py-11 sm:px-6 sm:py-14 lg:py-16">
          <div className="grid grid-cols-1 gap-6 sm:gap-8 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <p className="text-xs font-medium text-[#F59E0B]">House Notes</p>
              <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-[#F4F4F0]">
                Before you arrive
              </h2>
            </div>

            <div className="divide-y divide-white/10 lg:col-span-8">
              <div className="pb-5">
                <h3 className="text-base font-semibold text-[#F4F4F0]">
                  How does waitlist confirmation work?
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[#A1A1AA]">
                  After registering, confirm your commitment with a 50 ETB deposit via
                  Birr Gate (credited toward your pass). Organizers send confirmation
                  links in waves based on tier availability.
                </p>
              </div>
              <div className="py-5">
                <h3 className="text-base font-semibold text-[#F4F4F0]">
                  When is the warehouse address shared?
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[#A1A1AA]">
                  Exact Bole venue pin and entry QR codes are emailed to confirmed
                  guests 24 hours before doors open at 9:00 PM.
                </p>
              </div>
              <div className="pt-5">
                <h3 className="text-base font-semibold text-[#F4F4F0]">
                  Can we update our group size later?
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[#A1A1AA]">
                  Yes—reply to your confirmation email or let your host know before the
                  final headcount locks 48 hours prior to the night.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <footer className="bg-[#09090B]">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-xs text-[#71717A] sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p className="font-display text-sm font-semibold text-[#F4F4F0]">NOCTURNE</p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <a href="#the-night" className="inline-flex min-h-[36px] items-center hover:text-[#F4F4F0]">
              The Night
            </a>
            <a href="#tiers" className="inline-flex min-h-[36px] items-center hover:text-[#F4F4F0]">
              Ticket Tiers
            </a>
            <a href="#waitlist" className="inline-flex min-h-[36px] items-center hover:text-[#F4F4F0]">
              Waitlist
            </a>
            <span className="inline-flex min-h-[36px] items-center">21+ Entry · Strictly Guestlist</span>
          </div>
        </div>
      </footer>
    </>
  );
}
