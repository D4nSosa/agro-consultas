import test from 'node:test';
import assert from 'node:assert/strict';

import { detectChanges } from '../forestal/services/changeDetectionService.js';
import { ChangeReport } from '../forestal/components/ChangeReport.js';
import { ForestTimeline } from '../forestal/components/ForestTimeline.js';

const geometry = {
  type: 'Polygon',
  coordinates: [[
    [-54.68, -26.85], [-54.62, -26.85], [-54.62, -26.90],
    [-54.68, -26.90], [-54.68, -26.85]
  ]]
};

function observation(productId, matrix, extra = {}) {
  return {
    available: true,
    productId,
    acquisitionDate: productId === 'scene-a' ? '2025-01-01' : '2025-12-31',
    stats: {
      mean: 0.5,
      ndviMatrix: matrix,
      crs: 'EPSG:32621',
      transform: [10, 0, 500000, 0, -10, 7000000],
      roiPixelCount: 4,
      aoiCoveragePercent: 100,
      aoiAreaHa: 3000,
      sampleCount: 3,
      ...extra
    }
  };
}

test('change detection restricts hectares to valid paired pixel coverage', () => {
  const a = observation('scene-a', [[0.1, 0.2], [0.3, null]]);
  const b = observation('scene-b', [[0.3, 0.2], [0.1, null]]);
  const result = detectChanges(a, b, geometry);
  console.log('DEBUG_CHANGE_A', JSON.stringify(a));
  console.log('DEBUG_CHANGE_B', JSON.stringify(b));
  console.log('DEBUG_CHANGE_RESULT', JSON.stringify(result));

  assert.equal(result.spatialComparisonAvailable, true);
  assert.equal(result.validPairPixels, 3);
  assert.equal(result.roiPixelCount, 4);
  assert.equal(result.validPairCoveragePercent, 75);
  assert.ok(result.observedAreaHa < result.totalAreaHa);
  assert.ok(Math.abs(result.observedAreaHa - result.totalAreaHa * 0.75) < 0.01);

  const classifiedArea = ['decrease', 'stable', 'increase']
    .reduce((sum, key) => sum + result.breakdown[key].hectares, 0);
  assert.equal(classifiedArea, result.observedAreaHa);
  assert.ok(result.unobservedAreaHa > 0);
  assert.equal(result.pixelChangeThresholdStatus, 'UMBRAL_OPERATIVO_NO_VALIDADO');
  assert.ok(!result.classification.includes('SIGNIFICATIVA'));
});

test('change detection does not claim pixel alignment when CRS or transform is missing', () => {
  const a = observation('scene-a', [[0.1, 0.2], [0.3, null]], { crs: null });
  const b = observation('scene-b', [[0.3, 0.2], [0.1, null]], { crs: null });
  const result = detectChanges(a, b, geometry);

  assert.equal(result.spatialComparisonAvailable, false);
  assert.equal(result.breakdown.decrease.percent, 'N/D');
});

test('catalog scenes without processed NDVI remain scene-identified, not analyzed', () => {
  const a = { available: false, productId: 'scene-a', acquisitionDate: '2025-01-01' };
  const b = { available: false, productId: 'scene-b', acquisitionDate: '2025-12-31' };
  const result = detectChanges(a, b, geometry);

  assert.equal(result.status, 'SCENE_IDENTIFIED');
  assert.equal(result.classification, 'ESCENA_SIN_NDVI_PROCESADO');
  assert.equal(result.breakdown.decrease.percent, 'N/D');
});



test('forest report escapes user-controlled HTML before rendering', () => {
  const report = new ChangeReport('unused');
  assert.equal(
    report.escapeHtml('<script>alert("x")</script> &'),
    '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp;'
  );
});



test('paired coverage accounts for incomplete STAC scene footprints', () => {
  const a = observation('scene-a', [[0.1, 0.2], [0.3, null]], { aoiCoveragePercent: 80 });
  const b = observation('scene-b', [[0.3, 0.2], [0.1, null]], { aoiCoveragePercent: 90 });
  const result = detectChanges(a, b, geometry);

  assert.equal(result.sceneCoveragePercent, 80);
  assert.equal(result.validPairCoveragePercent, 60);
  assert.ok(Math.abs(result.observedAreaHa - result.totalAreaHa * 0.6) < 0.01);
});



test('forest timeline escapes external satellite metadata', () => {
  const timeline = new ForestTimeline('unused', null);
  assert.equal(timeline.escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
});



test('client change detection rejects scenes from the same acquisition day', () => {
  const a = {
    ...observation('scene-a', [[0.1, 0.2], [0.3, null]]),
    acquisitionDate: '2025-01-10T10:00:00Z'
  };
  const b = {
    ...observation('scene-b', [[0.3, 0.2], [0.1, null]]),
    acquisitionDate: '2025-01-10T14:00:00Z'
  };
  const result = detectChanges(a, b, geometry);

  assert.equal(result.status, 'UNAVAILABLE');
  assert.equal(result.classification, 'PAR_NO_TEMPORAL');
  assert.equal(result.spatialComparisonAvailable, false);
});
