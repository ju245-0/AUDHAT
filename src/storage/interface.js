// Storage boundary: the ONLY place the rest of the app talks to when it saves or reads performance records.
//
// Rules (see CLAUDE.md):
//   - Activities, screens and scoring (including src/scoring_v3/) never touch IndexedDB, localStorage, fetch, etc. directly.
//   - Scoring functions are pure: the caller reads records through this interface and passes the data in.
//   - Swapping IndexedDB for server storage later must only change the implementation behind this interface.
//
// The interface is backend-agnostic: three async functions, plain JSON-serializable values in and out,
// no backend types (no IDBRequest, no Response, no Blob) ever leak out.
//
// A storage object has exactly these methods:
//
//   saveRecord(record)    -> Promise<string>        Stores a record (upsert by id). Returns the record id.
//   getRecords(query)     -> Promise<Record[]>      Full records that match the query (oldest recordedAt first).
//   listRecords(query)    -> Promise<Summary[]>     Same matches, but without the `data` payload (cheap listing).
//
// Record (envelope + payload):
//   {
//     id?:        string   assigned by the storage when missing; saving again with the same id replaces that record
//     userId:     string   who performed the activity
//     activityId: string   e.g. 'song_word'
//     sessionId?: string
//     kind?:      string   free label for the record type (e.g. 'trial', 'session')
//     recordedAt: string   ISO 8601 UTC timestamp, e.g. '2026-11-18T09:00:00.000Z'
//     data:       object   the payload: raw judgment data and tags (JSON-serializable only)
//   }
//
// Query (every field optional; all given fields must match; an empty query matches everything):
//   { ids?: string[], userId?, activityId?, sessionId?, kind?, from?: ISO string, to?: ISO string }
//   `from` and `to` are inclusive and compared on `recordedAt` as instants (time values), not as text.
//
// Summary: the record without `data`.
//
// Backends: memoryStorage.js (tests) and indexedDbStorage.js (the browser). createStorage() in factory.js picks one.
// Both must pass the same contract tests (tests/storage/contract.js). A backend may also offer an optional close().
// Errors: a record or query that breaks the rules is a TypeError; storage failures are typed errors from errors.js
// (StorageUnavailableError, StorageBlockedError, StorageQuotaError, StorageVersionError).
//
// Re-scoring principle: store raw data + tags here, never derived scores as the source of truth.

export const STORAGE_METHODS = Object.freeze(['saveRecord', 'getRecords', 'listRecords']);

const REQUIRED_STRING_FIELDS = ['userId', 'activityId', 'recordedAt'];
const OPTIONAL_STRING_FIELDS = ['id', 'sessionId', 'kind'];
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/** True for objects made by `{}` / JSON (no class instances such as Date, Map, Set). */
function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Throws TypeError unless `value` can survive a trip through JSON unchanged
 * (finite numbers, strings, booleans, null, arrays, plain objects). `undefined` is rejected on purpose:
 * JSON would silently drop it, which hides bugs. Omit the key instead.
 */
export function assertJsonSafe(value, path = 'record') {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`${path}: number must be finite (got ${value})`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => assertJsonSafe(item, `${path}[${i}]`));
    return;
  }
  if (isPlainObject(value)) {
    for (const [key, item] of Object.entries(value)) assertJsonSafe(item, `${path}.${key}`);
    return;
  }
  throw new TypeError(`${path}: not JSON-serializable (${value === undefined ? 'undefined' : typeof value})`);
}

/** Throws TypeError when the record does not follow the envelope described above. */
export function validateRecord(record) {
  if (!isPlainObject(record)) throw new TypeError('record must be a plain object');
  for (const field of REQUIRED_STRING_FIELDS) {
    if (typeof record[field] !== 'string' || record[field] === '') throw new TypeError(`record.${field} must be a non-empty string`);
  }
  for (const field of OPTIONAL_STRING_FIELDS) {
    if (field in record && (typeof record[field] !== 'string' || record[field] === '')) throw new TypeError(`record.${field} must be a non-empty string when present`);
  }
  if (!ISO_UTC.test(record.recordedAt)) throw new TypeError('record.recordedAt must be an ISO 8601 UTC string like 2026-11-18T09:00:00.000Z');
  if (!isPlainObject(record.data)) throw new TypeError('record.data must be a plain object');
  assertJsonSafe(record);
}

/** Throws TypeError unless `storage` offers the three methods of the interface. */
export function assertStorage(storage) {
  for (const method of STORAGE_METHODS) {
    if (!storage || typeof storage[method] !== 'function') throw new TypeError(`storage.${method} is missing`);
  }
}
