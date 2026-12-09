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
  at TEXT NOT NULL,
  role TEXT
);
CREATE TABLE IF NOT EXISTS subject_profiles (
  subjectId INTEGER PRIMARY KEY REFERENCES users(id),
  name TEXT NOT NULL,
  birthDate TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS consultations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subjectId INTEGER NOT NULL REFERENCES users(id),
  counselorId INTEGER NOT NULL REFERENCES users(id),
  consultDate TEXT NOT NULL,
  story TEXT NOT NULL DEFAULT '',
  opinion TEXT NOT NULL DEFAULT '',
  prescription TEXT NOT NULL DEFAULT '',
  savedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_consult_subject ON consultations(subjectId, consultDate);
CREATE TABLE IF NOT EXISTS subject_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subjectId INTEGER NOT NULL REFERENCES users(id),
  version INTEGER NOT NULL,
  document TEXT NOT NULL,
  savedAt TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  UNIQUE (subjectId, version)
);
CREATE TABLE IF NOT EXISTS subject_plan_active (
  subjectId INTEGER PRIMARY KEY REFERENCES users(id),
  version INTEGER NOT NULL
);
${['settings_versions', 'counselor_notes', 'audit_log', 'records', 'consultations', 'subject_plans'].map((t) => `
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

/**
 * Schema migrations: ADDITIVE ONLY (new columns with defaults / nullable, new tables, new indexes). Never drop, rename, retype or rewrite data.
 * Each one has a stable id; the id is written to `schema_migrations` once it has run, so it never runs twice. `up` must also be safe on a database
 * that already has the change (a fresh database is created from SCHEMA, which already contains it) and runs inside the migration transaction.
 * To add one: append to MIGRATIONS (never edit or reorder old ones), update SCHEMA so fresh databases match, add a test that opens an old-schema file.
 */
export const MIGRATIONS = [
  { id: '2026-12-b2a-counselor-notes-entry-types', up(db) {
    // B2a: entry types for the counselor log (note | exclusion | exclusion_revoked); an exclusion points at a record id and carries a reason
    const have = new Set(db.prepare('PRAGMA table_info(counselor_notes)').all().map((c) => c.name));
    if (!have.has('entryType')) db.exec("ALTER TABLE counselor_notes ADD COLUMN entryType TEXT NOT NULL DEFAULT 'note'");
    if (!have.has('recordRef')) db.exec('ALTER TABLE counselor_notes ADD COLUMN recordRef TEXT');
    if (!have.has('reason')) db.exec('ALTER TABLE counselor_notes ADD COLUMN reason TEXT');
  } },
  { id: '2026-12-audit-log-role', up(db) {
    // Roles plan step 4: the role the actor acted as (admin | designer | counselor | subject), chosen by the server. Old rows stay NULL. The append-only triggers only block UPDATE / DELETE, so ADD COLUMN is allowed.
    const have = new Set(db.prepare('PRAGMA table_info(audit_log)').all().map((c) => c.name));
    if (!have.has('role')) db.exec('ALTER TABLE audit_log ADD COLUMN role TEXT');
  } },
  { id: '2026-12-subject-profiles', up(db) {
    // Counselor redesign stage 1: name + birth date in their OWN table (never in records / settings / logs). Readable by the admin and the linked counselors only (services.js).
    db.exec('CREATE TABLE IF NOT EXISTS subject_profiles (subjectId INTEGER PRIMARY KEY REFERENCES users(id), name TEXT NOT NULL, birthDate TEXT NOT NULL, updatedAt TEXT NOT NULL)');
  } },
  { id: '2026-12-consultations', up(db) {
    // Counselor redesign stage 2: append-only consultation records (one row per saved version of a consult date). Rows are immutable (triggers).
    db.exec(`CREATE TABLE IF NOT EXISTS consultations (id INTEGER PRIMARY KEY AUTOINCREMENT, subjectId INTEGER NOT NULL REFERENCES users(id), counselorId INTEGER NOT NULL REFERENCES users(id), consultDate TEXT NOT NULL, story TEXT NOT NULL DEFAULT '', opinion TEXT NOT NULL DEFAULT '', prescription TEXT NOT NULL DEFAULT '', savedAt TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_consult_subject ON consultations(subjectId, consultDate);
CREATE TRIGGER IF NOT EXISTS consultations_no_update BEFORE UPDATE ON consultations BEGIN SELECT RAISE(ABORT, 'consultations rows are immutable'); END;
CREATE TRIGGER IF NOT EXISTS consultations_no_delete BEFORE DELETE ON consultations BEGIN SELECT RAISE(ABORT, 'consultations rows are immutable'); END;`);
  } },
  { id: '2026-12-subject-plans', up(db) {
    // Designer mode, individual design: per-participant activity selection, append-only versions (immutable rows) plus a pointer to the one in use.
    db.exec(`CREATE TABLE IF NOT EXISTS subject_plans (id INTEGER PRIMARY KEY AUTOINCREMENT, subjectId INTEGER NOT NULL REFERENCES users(id), version INTEGER NOT NULL, document TEXT NOT NULL, savedAt TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', UNIQUE (subjectId, version));
CREATE TABLE IF NOT EXISTS subject_plan_active (subjectId INTEGER PRIMARY KEY REFERENCES users(id), version INTEGER NOT NULL);
CREATE TRIGGER IF NOT EXISTS subject_plans_no_update BEFORE UPDATE ON subject_plans BEGIN SELECT RAISE(ABORT, 'subject_plans rows are immutable'); END;
CREATE TRIGGER IF NOT EXISTS subject_plans_no_delete BEFORE DELETE ON subject_plans BEGIN SELECT RAISE(ABORT, 'subject_plans rows are immutable'); END;`);
  } },
];

function migrate(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, appliedAt TEXT NOT NULL)');
  const done = new Set(db.prepare('SELECT id FROM schema_migrations').all().map((r) => r.id));
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    tx(db, () => { m.up(db); db.prepare('INSERT INTO schema_migrations(id, appliedAt) VALUES (?, ?)').run(m.id, new Date().toISOString()); });
  }
}

/** Run fn inside one transaction (all-or-nothing). fn is synchronous on purpose: no await between the reads and writes. */
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const out = fn(); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
