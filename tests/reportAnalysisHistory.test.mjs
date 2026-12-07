import test from 'node:test';
import assert from 'node:assert/strict';
import { compareReportHistoryEvents } from '../services/reportAnalysisHistory.js';

test('compara solo métricas numéricas con la misma ruta y fuente', () => {
  const previous = {
    section: 'forest-terrain',
    source: 'Copernicus DEM GLO-30',
    payload: { elevation: { mean: 120.5, min: 110, max: 140 }, status: 'REAL', recordedAt: '2026-12-01T00:00:00Z' }
  };
  const current = {
    section: 'forest-terrain',
    source: 'Copernicus DEM GLO-30',
    payload: { elevation: { mean: 121.25, min: 110, max: 142 }, status: 'REAL', recordedAt: '2026-12-02T00:00:00Z' }
  };
  const changes = compareReportHistoryEvents(current, previous);
  assert.deepEqual(changes.map(item => item.path), ['elevation.max', 'elevation.mean']);
  assert.equal(changes[0].delta, 2);
  assert.equal(changes[1].delta, 0.75);
});

test('no compara secciones o fuentes distintas', () => {
  const base = { section: 'ndvi', source: 'Sentinel-2', payload: { mean: 0.4 } };
  assert.deepEqual(compareReportHistoryEvents({ ...base, source: 'Landsat' }, base), []);
  assert.deepEqual(compareReportHistoryEvents({ ...base, section: 'sar' }, base), []);
});

test('ignora coordenadas, fechas, arrays y valores no numéricos', () => {
  const previous = { section: 'agro', source: 'same', payload: { lat: -28, lng: -56, updatedAt: '2026-12-01', values: [1, 2], label: 'A', score: 5 } };
  const current = { section: 'agro', source: 'same', payload: { lat: -27, lng: -55, updatedAt: '2026-12-02', values: [9, 8], label: 'B', score: 7 } };
  assert.deepEqual(compareReportHistoryEvents(current, previous), [{ path: 'score', previous: 5, current: 7, delta: 2 }]);
});
