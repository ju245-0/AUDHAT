// The single entry point for saving and reading records. Import from here, never from a backend file.
// Only the in-memory implementation exists so far (for tests). Persistent storage is added later behind the same interface.
export { STORAGE_METHODS, assertJsonSafe, assertStorage, validateRecord } from './interface.js';
export { createMemoryStorage } from './memoryStorage.js';
