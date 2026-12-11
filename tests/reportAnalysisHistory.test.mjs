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


function createIndexedDbMock() {
  const databases = new Map();
  class MockDatabase {
    constructor() {
      this.stores = new Map();
      this.objectStoreNames = { contains: name => this.stores.has(name) };
    }
    createObjectStore(name, options = {}) {
      const records = new Map();
      this.stores.set(name, records);
      return {
        createIndex() {},
        _records: records,
        keyPath: options.keyPath
      };
    }
    transaction(name) {
      const records = this.stores.get(name);
      const tx = {
        error: null,
        pending: 0,
        finished: false,
        objectStore() {
          const enqueue = (operation, withResult = false) => {
            const request = withResult ? {} : null;
            tx.pending += 1;
            queueMicrotask(() => {
              if (tx.finished) return;
              try {
                const value = operation();
                if (request) {
                  request.result = value;
                  request.onsuccess?.();
                }
              } catch (error) {
                tx.error = error;
                request && (request.error = error);
                request?.onerror?.();
                tx.onabort?.();
                tx.finished = true;
                return;
              }
              tx.pending -= 1;
              if (tx.pending === 0) setTimeout(() => {
                if (!tx.finished && tx.pending === 0) {
                  tx.finished = true;
                  tx.oncomplete?.();
                }
              }, 0);
            });
            return request;
          };
          return {
            put(value) { enqueue(() => records.set(value.id, structuredClone(value))); },
            getAll() { return enqueue(() => [...records.values()].map(value => structuredClone(value)), true); },
            delete(key) { enqueue(() => records.delete(key)); }
          };
        },
        abort() {
          if (tx.finished) return;
          tx.finished = true;
          tx.error = new Error('Transaction aborted');
          tx.onabort?.();
        }
      };
      return tx;
    }
    close() {}
  }
  return {
    open(name) {
      const request = {};
      queueMicrotask(() => {
        let database = databases.get(name);
        if (!database) {
          database = new MockDatabase();
          databases.set(name, database);
          request.result = database;
          request.onupgradeneeded?.();
        } else request.result = database;
        request.onsuccess?.();
      });
      return request;
    }
  };
}

function installIndexedDb(t, value) {
  if (arguments.length < 2) value = createIndexedDbMock();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'indexedDB', previous);
    else delete globalThis.indexedDB;
  });
}

test('persiste eventos, ordena por fecha y aísla lotes con la misma geometría', async t => {
  installIndexedDb(t);
  const { recordReportHistoryEvent, getReportHistory } = await import('../services/reportAnalysisHistory.js');
  for (const [lotId, recordedAt, value] of [
    ['lot-a', '2026-12-01T10:00:00.000Z', 1],
    ['lot-b', '2026-12-02T10:00:00.000Z', 2],
    ['lot-a', '2026-12-03T10:00:00.000Z', 3]
  ]) {
    await recordReportHistoryEvent({
      geometryFingerprint: 'geo-shared', lotId, section: 'forest-terrain',
      source: 'Copernicus DEM', recordedAt, payload: { elevation: value }
    });
  }
  const events = await getReportHistory({ geometryFingerprint: 'geo-shared', lotId: 'lot-a' });
  assert.equal(events.length, 2);
  assert.deepEqual(events.map(event => event.payload.elevation), [3, 1]);
  assert.ok(events.every(event => event.lotId === 'lot-a'));
});

test('retiene los 250 eventos más recientes por lote sin afectar otros lotes', async t => {
  installIndexedDb(t);
  const { recordReportHistoryEvent, getReportHistory } = await import('../services/reportAnalysisHistory.js');
  for (let index = 0; index < 252; index += 1) {
    await recordReportHistoryEvent({
      geometryFingerprint: 'geo-a', lotId: 'lot-a', section: 'ndvi',
      recordedAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
      payload: { index }
    });
  }
  await recordReportHistoryEvent({
    geometryFingerprint: 'geo-a', lotId: 'lot-b', section: 'ndvi',
    payload: { index: 'other-lot' }
  });
  const events = await getReportHistory({ geometryFingerprint: 'geo-a', lotId: 'lot-a' }, { limit: 500 });
  assert.equal(events.length, 250);
  assert.equal(events[0].payload.index, 251);
  assert.equal(events.at(-1).payload.index, 2);
  const otherLot = await getReportHistory({ geometryFingerprint: 'geo-a', lotId: 'lot-b' });
  assert.equal(otherLot.length, 1);
});

test('rechaza explícitamente cuando IndexedDB no está disponible', async t => {
  installIndexedDb(t, undefined);
  const { recordReportHistoryEvent, getReportHistory } = await import('../services/reportAnalysisHistory.js');
  await assert.rejects(
    recordReportHistoryEvent({ geometryFingerprint: 'geo-a', section: 'ndvi', payload: {} }),
    /no ofrece IndexedDB/
  );
  await assert.rejects(getReportHistory({ geometryFingerprint: 'geo-a' }), /no ofrece IndexedDB/);
});
