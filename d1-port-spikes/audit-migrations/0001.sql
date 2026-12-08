CREATE TABLE records (id INTEGER PRIMARY KEY AUTOINCREMENT, subjectId INTEGER NOT NULL, clientRecordId TEXT NOT NULL, raw TEXT NOT NULL, UNIQUE(subjectId, clientRecordId));
CREATE TABLE counselor_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, subjectId INTEGER NOT NULL, counselorId INTEGER NOT NULL, text TEXT NOT NULL, entryType TEXT NOT NULL DEFAULT 'note', recordRef TEXT, reason TEXT);
CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT, target TEXT);
INSERT INTO records(subjectId, clientRecordId, raw) VALUES (1, 'rec-1', '{"kind":"session"}'), (1, 'rec-2', '{"kind":"flow"}');
