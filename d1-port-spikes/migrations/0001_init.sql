CREATE TABLE settings_versions (
  ownerType TEXT NOT NULL, ownerId INTEGER NOT NULL, version INTEGER NOT NULL,
  document TEXT NOT NULL, savedAt TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (ownerType, ownerId, version));
CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT, target TEXT);
CREATE TABLE records (id INTEGER PRIMARY KEY AUTOINCREMENT, subjectId INTEGER NOT NULL, clientRecordId TEXT NOT NULL,
  contentHash TEXT NOT NULL, raw TEXT NOT NULL, UNIQUE (subjectId, clientRecordId));
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'append-only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'append-only'); END;
CREATE TRIGGER sv_no_update BEFORE UPDATE ON settings_versions BEGIN SELECT RAISE(ABORT, 'append-only'); END;
