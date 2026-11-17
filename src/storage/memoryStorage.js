// In-memory implementation of the storage interface (see interface.js). Used by tests.
// Nothing is persisted: data lives only as long as the returned object. Each call creates an independent store.
import { validateRecord } from './interface.js';

const clone = (value) => JSON.parse(JSON.stringify(value));

/** True when `record` satisfies every field given in `query` (empty query matches all). */
function matches(record, query) {
  if (query.ids && !query.ids.includes(record.id)) return false;
  for (const field of ['userId', 'activityId', 'sessionId', 'kind']) {
    if (query[field] !== undefined && record[field] !== query[field]) return false;
  }
  // Compare as instants (not as strings): '...:00Z' and '...:00.000Z' are the same moment.
  const at = Date.parse(record.recordedAt);
  if (query.from !== undefined && at < Date.parse(query.from)) return false;
  if (query.to !== undefined && at > Date.parse(query.to)) return false;
  return true;
}

export function createMemoryStorage() {
  /** @type {Map<string, {record: object, order: number}>} */
  const records = new Map();
  let idCounter = 0;
  let orderCounter = 0;

  const select = (query = {}) =>
    [...records.values()]
      .filter(({ record }) => matches(record, query))
      .sort((a, b) => Date.parse(a.record.recordedAt) - Date.parse(b.record.recordedAt) || a.order - b.order)
      .map(({ record }) => record);

  return {
    async saveRecord(record) {
      validateRecord(record);
      const stored = clone(record);
      if (stored.id === undefined) stored.id = `mem-${++idCounter}`;
      const existing = records.get(stored.id);
      // Replacing keeps the original position among records with the same recordedAt.
      records.set(stored.id, { record: stored, order: existing ? existing.order : ++orderCounter });
      return stored.id;
    },

    async getRecords(query = {}) {
      return select(query).map(clone); // copies: callers cannot change what is stored
    },

    async listRecords(query = {}) {
      return select(query).map((record) => {
        const { data, ...summary } = clone(record); // eslint-disable-line no-unused-vars
        return summary;
      });
    },
  };
}
