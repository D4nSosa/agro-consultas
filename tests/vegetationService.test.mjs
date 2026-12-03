import test from 'node:test';
import assert from 'node:assert/strict';

import { getVegetationInterpretation } from '../forestal/services/vegetationService.js';

test('NDVI interpretation reports observed value without uncalibrated vigor classes', () => {
  const high = getVegetationInterpretation(0.91);
  const low = getVegetationInterpretation(0.12);

  assert.match(high, /0\.910/);
  assert.match(low, /0\.120/);
  assert.doesNotMatch(high, /vigor alto|vegetación densa/i);
  assert.doesNotMatch(low, /estrés|vegetación escasa/i);
  assert.match(high, /no determina por sí solo/i);
});

test('NDVI interpretation reports unavailable when statistics are missing', () => {
  assert.match(getVegetationInterpretation(null), /^N\/D/);
});
