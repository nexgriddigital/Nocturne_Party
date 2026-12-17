import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWaitlistCsv,
  calculateRevenueProjection,
  formatCurrency,
  sanitizeCsvCell,
} from './revenue.ts';
import type { EventConfig, WaitlistEntry } from '../types/event.ts';

const sampleConfig: EventConfig = {
  title: 'Nocturne',
  subtitle: 'Warehouse session',
  dateLabel: 'Sat Dec 26',
  timeLabel: '10 PM - 4 AM',
  venueNeighborhood: 'Arts District',
  entryPolicy: '21+',
  totalCapacity: 200,
  conversionRatePct: 80,
  avgBarSpendPerGuest: 20,
  contingencyPct: 10,
  tiers: [
    {
      id: 'early',
      name: 'Early Bird',
      price: 25,
      capacity: 50,
      description: 'Early entry',
      perks: ['Drink token'],
    },
    {
      id: 'ga',
      name: 'General',
      price: 40,
      capacity: 150,
      description: 'Standard entry',
      perks: ['Full access'],
    },
  ],
  expenses: [
    { id: 'e1', category: 'Venue', label: 'Space rental', amount: 2000 },
    { id: 'e2', category: 'Audio', label: 'Sound rig', amount: 1000 },
  ],
};

const sampleEntries: WaitlistEntry[] = [
  {
    id: 'w1',
    name: 'Maya Lin',
    email: 'maya@example.com',
    handleOrPhone: '@mayalin',
    tierId: 'early',
    partySize: 4,
    referralSource: 'Friend',
    note: '',
    status: 'confirmed',
    createdAt: '2026-12-01T10:00:00.000Z',
  },
  {
    id: 'w2',
    name: 'Devon Brooks',
    email: 'devon@example.com',
    handleOrPhone: '',
    tierId: 'ga',
    partySize: 5,
    referralSource: 'Instagram',
    note: '',
    status: 'pending',
    createdAt: '2026-12-02T10:00:00.000Z',
  },
  {
    id: 'w3',
    name: 'Declined Guest',
    email: 'no@example.com',
    handleOrPhone: '',
    tierId: 'ga',
    partySize: 4,
    referralSource: '',
    note: '',
    status: 'declined',
    createdAt: '2026-12-03T10:00:00.000Z',
  },
];

test('calculateRevenueProjection computes confirmed vs converted waitlist revenue and contingency', () => {
  const proj = calculateRevenueProjection(sampleConfig, sampleEntries);

  // Expenses: 2000 + 1000 = 3000; 10% contingency = 300 => 3300
  assert.equal(proj.totalBaseExpenses, 3000);
  assert.equal(proj.contingencyAmount, 300);
  assert.equal(proj.totalBudgetWithContingency, 3300);

  // Active requested guests exclude declined: 4 + 5 = 9
  assert.equal(proj.totalRequestedGuests, 9);
  assert.equal(proj.totalConfirmedGuests, 4);

  // Early tier: 4 confirmed * $25 = $100
  // GA tier: 5 pending * 80% = 4 projected paid * $40 = $160
  // Total ticket revenue = 260, projectedPaidGuests = 8
  assert.equal(proj.projectedPaidGuests, 8);
  assert.equal(proj.confirmedTicketRevenue, 100);
  assert.equal(proj.projectedTicketRevenue, 260);
  // Bar revenue: 8 * $20 = $160
  assert.equal(proj.projectedBarRevenue, 160);
  assert.equal(proj.totalProjectedGrossRevenue, 420);
  assert.equal(proj.projectedNetProfit, 420 - 3300);
  assert.ok(proj.maxCapacityGrossRevenue > proj.totalProjectedGrossRevenue);
  assert.ok(proj.breakEvenProgressPct >= 0 && proj.breakEvenProgressPct <= 100);
});

test('calculateRevenueProjection caps tier projection at tier capacity', () => {
  const highDemandEntries: WaitlistEntry[] = [
    {
      id: 'w99',
      name: 'Large Crew',
      email: 'crew@example.com',
      handleOrPhone: '',
      tierId: 'early',
      partySize: 100,
      referralSource: '',
      note: '',
      status: 'pending',
      createdAt: '2026-12-01T10:00:00.000Z',
    },
  ];
  const proj = calculateRevenueProjection(sampleConfig, highDemandEntries, {
    conversionRatePct: 100,
  });
  const early = proj.tierBreakdown.find((t) => t.tierId === 'early');
  assert.equal(early?.projectedPaidGuests, 50);
  assert.equal(early?.projectedTicketRevenue, 50 * 25);
});

test('formatCurrency formats positive and negative integers cleanly in ETB', () => {
  assert.equal(formatCurrency(1250), '1,250 ETB');
  assert.equal(formatCurrency(-450), '-450 ETB');
});

test('sanitizeCsvCell neutralizes spreadsheet formulas and escapes quotes', () => {
  assert.equal(sanitizeCsvCell('=SUM(A1:A2)'), `"'=SUM(A1:A2)"`);
  assert.equal(sanitizeCsvCell('+cmd'), `"'+cmd"`);
  assert.equal(sanitizeCsvCell('Maya "DJ" Lin'), '"Maya ""DJ"" Lin"');
  const csv = buildWaitlistCsv(sampleEntries, sampleConfig.tiers);
  assert.ok(csv.includes('Maya Lin'));
  assert.ok(csv.includes('Early Bird'));
});
