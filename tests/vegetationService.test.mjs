import test from 'node:test';
import assert from 'node:assert/strict';

import { getVegetationInterpretation } from '../forestal/services/vegetationService.js';
import { calculateNDVIValue, computeMatrixStats, getNDVIColor } from '../forestal/utils/raster.js';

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

test('NDVI distingue NoData de un cero espectral válido', () => {
  assert.equal(calculateNDVIValue(null, 0.2), null);
  assert.equal(calculateNDVIValue(undefined, 0.2), null);
  assert.equal(calculateNDVIValue(Number.NaN, 0.2), null);
  assert.equal(calculateNDVIValue(0, 0), null);
  assert.equal(calculateNDVIValue(0.2, 0.2), 0);
  assert.equal(getNDVIColor(null), '#9e9e9e');
});

test('NDVI limita resultados al rango físico esperado', () => {
  assert.ok(Math.abs(calculateNDVIValue(0.8, 0.2) - 0.6) < 1e-12);
  assert.equal(calculateNDVIValue(2, -1), 1);
  assert.equal(calculateNDVIValue(-1, 2), -1);
});

test('estadísticas sin píxeles válidos usan null y reportan conteos', () => {
  assert.deepEqual(computeMatrixStats([null, undefined, Number.NaN, 2, -2]), {
    min: null, max: null, mean: null, median: null, distribution: [], validCount: 0, totalCount: 5
  });
  assert.deepEqual(computeMatrixStats([]), {
    min: null, max: null, mean: null, median: null, distribution: [], validCount: 0, totalCount: 0
  });
});

test('estadísticas informan píxeles válidos y excluyen NoData', () => {
  const stats = computeMatrixStats([null, -0.2, 0, 0.4, 1, 1.1]);
  assert.equal(stats.validCount, 4);
  assert.equal(stats.totalCount, 6);
  assert.equal(stats.min, -0.2);
  assert.equal(stats.max, 1);
  assert.equal(stats.mean, 0.3);
  assert.equal(stats.median, 0.2);
});
