import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getConfirmationFilename,
  isConfirmationVerified,
  renderConfirmationPassDataUrl,
} from './confirmationCard.ts';

test('isConfirmationVerified returns true only when depositStatus is paid', () => {
  assert.equal(isConfirmationVerified({ depositStatus: 'paid' }), true);
  assert.equal(isConfirmationVerified({ depositStatus: 'pending' }), false);
  assert.equal(isConfirmationVerified({ depositStatus: 'unpaid' }), false);
  assert.equal(isConfirmationVerified({ depositStatus: 'failed' }), false);
  assert.equal(isConfirmationVerified(null), false);
});

test('renderConfirmationPassDataUrl refuses unconfirmed registrations', async () => {
  const result = await renderConfirmationPassDataUrl({
    id: 'wl-1',
    name: 'Abenezer Gezahegn',
    tierName: 'At Door Entrance',
    partySize: 1,
    estimatedTotal: 2000,
    position: 1,
    depositAmount: 50,
    depositStatus: 'unpaid',
    txRef: 'BG_TEST123',
  });
  assert.equal(result, null);
});

test('getConfirmationFilename sanitizes transaction ref and preserves PNG extension', () => {
  assert.equal(
    getConfirmationFilename({ position: 1, txRef: 'BG_6FA439C25E22FCCF' }),
    'nocturne-confirmation-1-BG_6FA439C25E22FCCF.png'
  );
  assert.equal(
    getConfirmationFilename({ position: 12, txRef: '../bad ref!' }),
    'nocturne-confirmation-12-badref.png'
  );
  assert.equal(
    getConfirmationFilename({ position: 4 }),
    'nocturne-confirmation-4.png'
  );
});
