import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateEventConfigUpdate,
  validateStatusUpdate,
  validateWaitlistPayload,
} from './validation.ts';

test('validateWaitlistPayload accepts valid guest payload and normalizes email', () => {
  const result = validateWaitlistPayload(
    {
      name: '  Elena Vance  ',
      email: 'ELENA@Example.COM ',
      handleOrPhone: '@elena.v',
      tierId: 'general',
      partySize: 2,
      referralSource: 'Friend',
      note: 'Excited for the set',
    },
    ['early-bird', 'general', 'vip']
  );

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.data.name, 'Elena Vance');
    assert.equal(result.data.email, 'elena@example.com');
    assert.equal(result.data.partySize, 2);
  }
});

test('validateWaitlistPayload rejects NoSQL operator objects and invalid party sizes', () => {
  const nosqlAttempt = validateWaitlistPayload(
    {
      name: 'Mallory',
      email: { $gt: '' },
      tierId: 'general',
      partySize: 1,
    },
    ['general']
  );
  assert.equal(nosqlAttempt.ok, false);

  const oversized = validateWaitlistPayload(
    {
      name: 'Crew',
      email: 'crew@example.com',
      tierId: 'general',
      partySize: 12,
    },
    ['general']
  );
  assert.equal(oversized.ok, false);
});

test('validateStatusUpdate rejects unknown status strings', () => {
  assert.equal(validateStatusUpdate({ status: 'confirmed' }).ok, true);
  assert.equal(validateStatusUpdate({ status: 'admin' }).ok, false);
});

test('validateEventConfigUpdate validates bounds and expense entries', () => {
  const invalid = validateEventConfigUpdate({
    title: '',
    subtitle: 'Sub',
    dateLabel: 'Sat',
    timeLabel: '10pm',
    venueNeighborhood: 'NYC',
    entryPolicy: '21+',
    totalCapacity: 100,
    conversionRatePct: 80,
    avgBarSpendPerGuest: 15,
    contingencyPct: 10,
    tiers: [],
    expenses: [],
  });
  assert.equal(invalid.ok, false);

  const valid = validateEventConfigUpdate({
    title: 'Nocturne',
    subtitle: 'Late night warehouse session',
    dateLabel: 'Sat, Dec 26',
    timeLabel: '9:00 PM – 3:30 AM',
    venueNeighborhood: 'Bole Atlas · Addis Ababa',
    entryPolicy: '21+ · Flash Black & White',
    totalCapacity: 250,
    conversionRatePct: 85,
    avgBarSpendPerGuest: 1200,
    contingencyPct: 10,
    tiers: [
      {
        id: 'general',
        name: 'At Door Entrance',
        price: 2000,
        capacity: 200,
        description: 'Full access',
        perks: ['Main floor'],
      },
    ],
    expenses: [{ id: 'venue', category: 'Venue', label: 'Terrace lease', amount: 120000 }],
  });
  assert.equal(valid.ok, true);
});
