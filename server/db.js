// SQLite storage (built-in node:sqlite). One connection; every multi-step write goes through tx() (BEGIN IMMEDIATE ... COMMIT).
// Immutable tables (settings_versions, counselor_notes, audit_log, records) are protected by triggers: UPDATE / DELETE abort.
import { DatabaseSync } from 'node:sqlite';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  loginId TEXT UNIQUE,
  passwordHash TEXT,
  status TEXT NOT NULL CHECK (status IN ('invited','active','disabled')),
  ownerDesignerId INTEGER REFERENCES users(id),
  resultDisclosure INTEGER NOT NULL DEFAULT 0,
  createdBy INTEGER REFERENCES users(id),
  createdAt TEXT NOT NULL,
  failedAttempts INTEGER NOT NULL DEFAULT 0,
  lockedUntil TEXT,
  passwordChangedAt TEXT
);
CREATE TABLE IF NOT EXISTS user_roles (
  userId INTEGER NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('admin','designer','counselor','subject')),
  PRIMARY KEY (userId, role)
);
CREATE TABLE IF NOT EXISTS code_counters (prefix TEXT PRIMARY KEY, n INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS invites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  userId INTEGER NOT NULL REFERENCES users(id),
  tokenHash TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL CHECK (purpose IN ('activation','reset')),
  createdAt TEXT NOT NULL,
  expiresAt TEXT NOT NULL,
  usedAt TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  userId INTEGER NOT NULL REFERENCES users(id),
  tokenHash TEXT NOT NULL UNIQUE,
  createdAt TEXT NOT NULL,
  expiresAt TEXT NOT NULL,
  revokedAt TEXT
);
CREATE TABLE IF NOT EXISTS counselor_subjects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  counselorId INTEGER NOT NULL REFERENCES users(id),
  subjectId INTEGER NOT NULL REFERENCES users(id),
  linkedAt TEXT NOT NULL,
  unlinkedAt TEXT
);
CREATE INDEX IF NOT EXISTS idx_links_subject ON counselor_subjects(subjectId);
CREATE TABLE IF NOT EXISTS settings_versions (
  ownerType TEXT NOT NULL CHECK (ownerType IN ('SYSTEM','DESIGNER')),
  ownerId INTEGER NOT NULL,
  version INTEGER NOT NULL,
  document TEXT NOT NULL,
  savedAt TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (ownerType, ownerId, version)
);
CREATE TABLE IF NOT EXISTS settings_active (
  ownerKey TEXT PRIMARY KEY,
  version INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subjectId INTEGER NOT NULL REFERENCES users(id),
  clientRecordId TEXT NOT NULL,
  contentHash TEXT NOT NULL,
  mode TEXT,
  raw TEXT NOT NULL,
  uploadedAt TEXT NOT NULL,
  uploadedUnderSettings TEXT,
  UNIQUE (subjectId, clientRecordId)
);
CREATE TABLE IF NOT EXISTS counselor_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subjectId INTEGER NOT NULL REFERENCES users(id),
  counselorId INTEGER NOT NULL REFERENCES users(id),
  text TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  correctionOf INTEGER REFERENCES counselor_notes(id),
  entryType TEXT NOT NULL DEFAULT 'note',
  recordRef TEXT,
  reason TEXT
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  at TEXT NOT NULL
);
${['settings_versions', 'counselor_notes', 'audit_log', 'records'].map((t) => `
CREATE TRIGGER IF NOT EXISTS ${t}_no_update BEFORE UPDATE ON ${t} BEGIN SELECT RAISE(ABORT, '${t} rows are immutable'); END;
CREATE TRIGGER IF NOT EXISTS ${t}_no_delete BEFORE DELETE ON ${t} BEGIN SELECT RAISE(ABORT, '${t} rows are immutable'); END;`).join('')}
CREATE TRIGGER IF NOT EXISTS users_no_delete BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT, 'accounts are never deleted, only disabled'); END;
`;

export function openDb(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

/** Additive, idempotent changes for databases made before a column existed (the immutable-row triggers only block UPDATE / DELETE, not new columns). */
function migrate(db) {
  const have = new Set(db.prepare('PRAGMA table_info(counselor_notes)').all().map((c) => c.name));
  // B2a: entry types for the counselor log (note | exclusion | exclusion_revoked); an exclusion points at a record id and carries a reason
  if (!have.has('entryType')) db.exec("ALTER TABLE counselor_notes ADD COLUMN entryType TEXT NOT NULL DEFAULT 'note'");
  if (!have.has('recordRef')) db.exec('ALTER TABLE counselor_notes ADD COLUMN recordRef TEXT');
  if (!have.has('reason')) db.exec('ALTER TABLE counselor_notes ADD COLUMN reason TEXT');
}

/** Run fn inside one transaction (all-or-nothing). fn is synchronous on purpose: no await between the reads and writes. */
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const out = fn(); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
