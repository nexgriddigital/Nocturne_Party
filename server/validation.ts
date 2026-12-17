import type { EventConfig, ExpenseItem, TicketTier, WaitlistStatus } from '../src/types/event.ts';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const VALID_STATUSES: ReadonlySet<WaitlistStatus> = new Set([
  'pending',
  'invited',
  'confirmed',
  'declined',
]);

export interface ValidatedWaitlistPayload {
  name: string;
  email: string;
  handleOrPhone: string;
  tierId: string;
  partySize: number;
  referralSource: string;
  note: string;
}

export function validateWaitlistPayload(
  raw: unknown,
  allowedTierIds: string[]
): { ok: true; data: ValidatedWaitlistPayload } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid request payload.' };
  }

  const obj = raw as Record<string, unknown>;

  if (typeof obj.name !== 'string') {
    return { ok: false, error: 'Full name is required.' };
  }
  const name = obj.name.trim();
  if (name.length < 2 || name.length > 80) {
    return { ok: false, error: 'Please enter a name between 2 and 80 characters.' };
  }

  if (typeof obj.email !== 'string') {
    return { ok: false, error: 'Email address is required.' };
  }
  const email = obj.email.trim().toLowerCase();
  if (email.length > 120 || !EMAIL_REGEX.test(email)) {
    return { ok: false, error: 'Please enter a valid email address.' };
  }

  const handleOrPhone =
    typeof obj.handleOrPhone === 'string' ? obj.handleOrPhone.trim().slice(0, 60) : '';

  if (typeof obj.tierId !== 'string' || !allowedTierIds.includes(obj.tierId)) {
    return { ok: false, error: 'Please select a valid ticket tier.' };
  }

  const partySizeNum =
    typeof obj.partySize === 'number'
      ? obj.partySize
      : typeof obj.partySize === 'string'
        ? Number.parseInt(obj.partySize, 10)
        : NaN;

  if (!Number.isInteger(partySizeNum) || partySizeNum < 1 || partySizeNum > 6) {
    return { ok: false, error: 'Party size must be between 1 and 6 guests.' };
  }

  const referralSource =
    typeof obj.referralSource === 'string' ? obj.referralSource.trim().slice(0, 60) : '';
  const note = typeof obj.note === 'string' ? obj.note.trim().slice(0, 200) : '';

  return {
    ok: true,
    data: {
      name,
      email,
      handleOrPhone,
      tierId: obj.tierId,
      partySize: partySizeNum,
      referralSource,
      note,
    },
  };
}

export function validateStatusUpdate(
  raw: unknown
): { ok: true; status: WaitlistStatus } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid status payload.' };
  }
  const status = (raw as Record<string, unknown>).status;
  if (typeof status !== 'string' || !VALID_STATUSES.has(status as WaitlistStatus)) {
    return { ok: false, error: 'Invalid waitlist status value.' };
  }
  return { ok: true, status: status as WaitlistStatus };
}

export function validateEventConfigUpdate(
  raw: unknown
): { ok: true; data: EventConfig } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid event configuration payload.' };
  }
  const obj = raw as Record<string, unknown>;

  const reqStr = (val: unknown, label: string, maxLen: number): string | null => {
    if (typeof val !== 'string') return null;
    const trimmed = val.trim();
    if (trimmed.length === 0 || trimmed.length > maxLen) return null;
    return trimmed;
  };

  const title = reqStr(obj.title, 'Title', 80);
  const subtitle = reqStr(obj.subtitle, 'Subtitle', 180);
  const dateLabel = reqStr(obj.dateLabel, 'Date', 60);
  const timeLabel = reqStr(obj.timeLabel, 'Time', 60);
  const venueNeighborhood = reqStr(obj.venueNeighborhood, 'Venue', 100);
  const entryPolicy = reqStr(obj.entryPolicy, 'Entry policy', 100);

  if (!title || !subtitle || !dateLabel || !timeLabel || !venueNeighborhood || !entryPolicy) {
    return { ok: false, error: 'All event overview fields must be non-empty text.' };
  }

  const totalCapacity = Number(obj.totalCapacity);
  const conversionRatePct = Number(obj.conversionRatePct);
  const avgBarSpendPerGuest = Number(obj.avgBarSpendPerGuest);
  const contingencyPct = Number(obj.contingencyPct);

  if (!Number.isInteger(totalCapacity) || totalCapacity < 10 || totalCapacity > 10000) {
    return { ok: false, error: 'Total capacity must be an integer between 10 and 10,000.' };
  }
  if (!Number.isFinite(conversionRatePct) || conversionRatePct < 0 || conversionRatePct > 100) {
    return { ok: false, error: 'Conversion rate must be between 0% and 100%.' };
  }
  if (!Number.isFinite(avgBarSpendPerGuest) || avgBarSpendPerGuest < 0 || avgBarSpendPerGuest > 100000) {
    return { ok: false, error: 'Bar spend per guest must be between 0 and 100,000 ETB.' };
  }
  if (!Number.isFinite(contingencyPct) || contingencyPct < 0 || contingencyPct > 50) {
    return { ok: false, error: 'Contingency percentage must be between 0% and 50%.' };
  }

  if (!Array.isArray(obj.tiers) || obj.tiers.length === 0 || obj.tiers.length > 6) {
    return { ok: false, error: 'Provide between 1 and 6 ticket tiers.' };
  }

  const tiers: TicketTier[] = [];
  for (const item of obj.tiers) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'Invalid ticket tier item.' };
    }
    const t = item as Record<string, unknown>;
    const id = typeof t.id === 'string' ? t.id.trim() : '';
    const name = typeof t.name === 'string' ? t.name.trim() : '';
    const description = typeof t.description === 'string' ? t.description.trim() : '';
    const price = Number(t.price);
    const capacity = Number(t.capacity);
    if (!id || !/^[a-z0-9-]+$/.test(id)) {
      return { ok: false, error: 'Tier ID must contain only lowercase letters, numbers, or hyphens.' };
    }
    if (!name || name.length > 50 || description.length > 160) {
      return { ok: false, error: 'Tier name and description must be valid text.' };
    }
    if (!Number.isFinite(price) || price < 0 || price > 500000) {
      return { ok: false, error: `Invalid price for tier "${name}".` };
    }
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 10000) {
      return { ok: false, error: `Invalid capacity for tier "${name}".` };
    }
    const perks = Array.isArray(t.perks)
      ? t.perks
          .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
          .map((p) => p.trim().slice(0, 80))
          .slice(0, 5)
      : [];

    tiers.push({
      id,
      name,
      price: Math.round(price),
      capacity,
      description,
      perks,
    });
  }

  if (!Array.isArray(obj.expenses) || obj.expenses.length > 40) {
    return { ok: false, error: 'Expenses must be a valid list (max 40 items).' };
  }

  const expenses: ExpenseItem[] = [];
  for (const item of obj.expenses) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'Invalid expense item.' };
    }
    const e = item as Record<string, unknown>;
    const id = typeof e.id === 'string' ? e.id.trim().slice(0, 40) : '';
    const category = typeof e.category === 'string' ? e.category.trim().slice(0, 40) : '';
    const label = typeof e.label === 'string' ? e.label.trim().slice(0, 80) : '';
    const amount = Number(e.amount);
    if (!id || !category || !label || !Number.isFinite(amount) || amount < 0 || amount > 50000000) {
      return { ok: false, error: 'Each expense must have a valid category, label, and non-negative amount.' };
    }
    expenses.push({
      id,
      category,
      label,
      amount: Math.round(amount),
    });
  }

  return {
    ok: true,
    data: {
      title,
      subtitle,
      dateLabel,
      timeLabel,
      venueNeighborhood,
      entryPolicy,
      totalCapacity,
      conversionRatePct: Math.round(conversionRatePct),
      avgBarSpendPerGuest: Math.round(avgBarSpendPerGuest),
      contingencyPct: Math.round(contingencyPct),
      tiers,
      expenses,
    },
  };
}
