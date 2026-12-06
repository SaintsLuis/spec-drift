import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyCodes, canShip, shippingCost } from './checkout.js';

test('BR-01: unpaid orders do not ship', () => {
  assert.equal(canShip({ subtotal: 10, paid: false, codes: [] }), false);
});

test('BR-02: free shipping over $50', () => {
  assert.equal(shippingCost({ subtotal: 60, paid: true, codes: [] }), 0);
});

test('BR-03: codes cannot be combined', () => {
  assert.throws(() => applyCodes({ subtotal: 60, paid: true, codes: ['A', 'B'] }));
});
