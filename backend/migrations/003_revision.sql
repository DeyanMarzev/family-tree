-- A counter that goes up with every change to people, links or photos, from
-- any code path (edits, batch saves, imports). Browsers poll it
-- (GET /api/revision) and reload when it moves. Card positions have their
-- own refresh and are not counted.
CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value INTEGER NOT NULL
);

INSERT OR IGNORE INTO meta (key, value) VALUES ('revision', 0);

CREATE TRIGGER IF NOT EXISTS revision_persons_insert AFTER INSERT ON persons
BEGIN UPDATE meta SET value = value + 1 WHERE key = 'revision'; END;
CREATE TRIGGER IF NOT EXISTS revision_persons_update AFTER UPDATE ON persons
BEGIN UPDATE meta SET value = value + 1 WHERE key = 'revision'; END;
CREATE TRIGGER IF NOT EXISTS revision_persons_delete AFTER DELETE ON persons
BEGIN UPDATE meta SET value = value + 1 WHERE key = 'revision'; END;
CREATE TRIGGER IF NOT EXISTS revision_relationships_insert AFTER INSERT ON relationships
BEGIN UPDATE meta SET value = value + 1 WHERE key = 'revision'; END;
CREATE TRIGGER IF NOT EXISTS revision_relationships_update AFTER UPDATE ON relationships
BEGIN UPDATE meta SET value = value + 1 WHERE key = 'revision'; END;
CREATE TRIGGER IF NOT EXISTS revision_relationships_delete AFTER DELETE ON relationships
BEGIN UPDATE meta SET value = value + 1 WHERE key = 'revision'; END;
CREATE TRIGGER IF NOT EXISTS revision_person_photos_insert AFTER INSERT ON person_photos
BEGIN UPDATE meta SET value = value + 1 WHERE key = 'revision'; END;
CREATE TRIGGER IF NOT EXISTS revision_person_photos_update AFTER UPDATE ON person_photos
BEGIN UPDATE meta SET value = value + 1 WHERE key = 'revision'; END;
CREATE TRIGGER IF NOT EXISTS revision_person_photos_delete AFTER DELETE ON person_photos
BEGIN UPDATE meta SET value = value + 1 WHERE key = 'revision'; END;
