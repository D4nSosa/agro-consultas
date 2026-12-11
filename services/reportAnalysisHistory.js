/**
 * Historial append-only de resultados territoriales.
 * IndexedDB evita duplicar el historial completo en localStorage y permite
 * conservar payloads analíticos mayores. El historial sigue siendo local
 * al navegador hasta que exista un backend persistente autenticado.
 */
const DATABASE_NAME = 'agro_consultas_history';
const DATABASE_VERSION = 1;
const STORE_NAME = 'events';
const MAX_EVENTS_PER_LOT = 250;

function openDatabase() {
  if (!globalThis.indexedDB) {
    return Promise.reject(new Error('Este navegador no ofrece IndexedDB; no se puede conservar el historial local.'));
  }
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        const store = database.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('geometryFingerprint', 'geometryFingerprint', { unique: false });
        store.createIndex('lotId', 'lotId', { unique: false });
        store.createIndex('recordedAt', 'recordedAt', { unique: false });
      }
    };
    let blocked = false;
    request.onsuccess = () => {
      const database = request.result;
      if (blocked) {
        database.close();
        return;
      }
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(request.error || new Error('No se pudo abrir el historial territorial.'));
    request.onblocked = () => {
      blocked = true;
      reject(new Error('La base histórica está bloqueada por otra pestaña.'));
    };
  });
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function historyIdentity(event) {
  const lotId = typeof event.lotId === 'string' && event.lotId.trim() ? event.lotId.trim() : null;
  const fingerprint = typeof event.geometryFingerprint === 'string' ? event.geometryFingerprint : null;
  return lotId ? 'lot:' + lotId : 'geometry:' + (fingerprint || 'unknown');
}

export async function recordReportHistoryEvent(input) {
  if (!input || typeof input !== 'object') throw new Error('El evento histórico no es válido.');
  if (!/^[a-z0-9-]{2,48}$/i.test(String(input.section || ''))) throw new Error('La sección histórica no es válida.');
  if (typeof input.geometryFingerprint !== 'string' || !input.geometryFingerprint) {
    throw new Error('El evento histórico necesita una huella geométrica.');
  }
  const payload = cloneJson(input.payload);
  const event = {
    id: globalThis.crypto?.randomUUID?.() || ('evt-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)),
    schemaVersion: 1,
    geometryFingerprint: input.geometryFingerprint,
    lotId: typeof input.lotId === 'string' ? input.lotId : null,
    lotName: typeof input.lotName === 'string' ? input.lotName.slice(0, 160) : null,
    section: String(input.section),
    module: String(input.module || 'unknown').slice(0, 80),
    source: input.source == null ? null : String(input.source).slice(0, 200),
    recordedAt: typeof input.recordedAt === 'string' && Number.isFinite(Date.parse(input.recordedAt))
      ? input.recordedAt : new Date().toISOString(),
    origin: ['import', 'snapshot'].includes(input.origin) ? input.origin : 'execution',
    payload
  };
  const database = await openDatabase();
  const identity = historyIdentity(event);
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    let result = null;
    let settled = false;
    const fail = error => {
      if (settled) return;
      settled = true;
      database.close();
      reject(error || new Error('Falló la escritura del historial territorial.'));
    };
    transaction.oncomplete = () => {
      if (settled) return;
      settled = true;
      database.close();
      resolve(result || { stored: true, id: event.id });
    };
    transaction.onerror = () => fail(transaction.error);
    transaction.onabort = () => fail(transaction.error || new Error('Se canceló la escritura del historial territorial.'));

    store.put(event);
    const request = store.getAll();
    request.onsuccess = () => {
      const sameLot = request.result.filter(item => historyIdentity(item) === identity)
        .sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt));
      sameLot.slice(MAX_EVENTS_PER_LOT).forEach(item => store.delete(item.id));
      result = { stored: true, id: event.id, retainedEvents: Math.min(sameLot.length, MAX_EVENTS_PER_LOT) };
    };
    request.onerror = () => transaction.abort();
  });
}

export async function getReportHistory(identityInput, options = {}) {
  const fingerprint = identityInput?.geometryFingerprint;
  const lotId = identityInput?.lotId;
  if (!fingerprint && !lotId) return [];
  const limit = Math.max(1, Math.min(500, Number(options.limit) || 50));
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).getAll();
    let result = [];
    let settled = false;
    const fail = error => {
      if (settled) return;
      settled = true;
      database.close();
      reject(error || new Error('No se pudo leer el historial territorial.'));
    };
    request.onsuccess = () => {
      // Explicit lot identity is strict: geometry-only legacy events cannot be
      // attributed safely when multiple workspace lots share the same geometry.
      const events = request.result.filter(event => lotId
        ? event.lotId === lotId
        : (fingerprint && event.geometryFingerprint === fingerprint)
      );
      events.sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt));
      result = events.slice(0, limit).map(cloneJson);
    };
    request.onerror = () => fail(request.error);
    transaction.oncomplete = () => {
      if (settled) return;
      settled = true;
      database.close();
      resolve(result);
    };
    transaction.onerror = () => fail(transaction.error);
    transaction.onabort = () => fail(transaction.error || new Error('Se canceló la lectura del historial territorial.'));
  });
}

function numericLeaves(value, prefix = '', result = {}, depth = 0) {
  if (depth > 8 || value === null || value === undefined) return result;
  if (typeof value === 'number' && Number.isFinite(value) && prefix) {
    result[prefix] = value;
    return result;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  for (const [key, child] of Object.entries(value)) {
    if (/^(updatedAt|recordedAt|timestamp|time|date|lat|lng|lon|latitude|longitude)$/i.test(key)) continue;
    numericLeaves(child, prefix ? prefix + '.' + key : key, result, depth + 1);
  }
  return result;
}

/**
 * Compara solo campos numéricos con la misma ruta y dentro de la misma sección
 * y fuente. No asigna unidades ni interpreta el sentido del cambio.
 */
export function compareReportHistoryEvents(current, previous) {
  if (!current || !previous || current.section !== previous.section || current.source !== previous.source) return [];
  const currentValues = numericLeaves(current.payload);
  const previousValues = numericLeaves(previous.payload);
  return Object.keys(currentValues)
    .filter(path => Object.prototype.hasOwnProperty.call(previousValues, path))
    .map(path => ({
      path,
      previous: previousValues[path],
      current: currentValues[path],
      delta: currentValues[path] - previousValues[path]
    }))
    .filter(item => Math.abs(item.delta) > 1e-9)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}

export const REPORT_HISTORY_DATABASE_NAME = DATABASE_NAME;
