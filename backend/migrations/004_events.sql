-- Life events beyond birth and death: burial, moves, baptism, adoption,
-- military service, school, work. Dates use the same forms as dob/dod.
CREATE TABLE IF NOT EXISTS person_events (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    date TEXT,
    place TEXT,
    note TEXT,
    source TEXT,
    added_by TEXT NOT NULL REFERENCES users(id),
    date_added TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_person_events_person ON person_events(person_id);

-- Events count as changes for live updates (see 003_revision.sql)
CREATE TRIGGER IF NOT EXISTS revision_events_insert AFTER INSERT ON person_events
BEGIN UPDATE meta SET value = value + 1 WHERE key = 'revision'; END;
CREATE TRIGGER IF NOT EXISTS revision_events_update AFTER UPDATE ON person_events
BEGIN UPDATE meta SET value = value + 1 WHERE key = 'revision'; END;
CREATE TRIGGER IF NOT EXISTS revision_events_delete AFTER DELETE ON person_events
BEGIN UPDATE meta SET value = value + 1 WHERE key = 'revision'; END;
