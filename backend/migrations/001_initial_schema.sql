PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin', 'editor', 'viewer')),
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS persons (
    id TEXT PRIMARY KEY,
    first_name TEXT NOT NULL,
    second_name TEXT,
    third_name TEXT,
    dob TEXT,
    dod TEXT,
    place_of_birth TEXT,
    current_residence TEXT,
    coordinates_lat REAL,
    coordinates_lng REAL,
    photo_url TEXT,
    gender TEXT NOT NULL DEFAULT 'unknown' CHECK(gender IN ('male', 'female', 'unknown')),
    notes TEXT,
    deceased INTEGER NOT NULL DEFAULT 0,
    added_by TEXT NOT NULL REFERENCES users(id),
    date_added TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS person_photos (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    photo_url TEXT NOT NULL,
    thumb_url TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    added_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS relationships (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK(type IN ('partner', 'parent-child')),
    person_a TEXT NOT NULL REFERENCES persons(id),
    person_b TEXT NOT NULL REFERENCES persons(id),
    status TEXT CHECK(status IN ('current', 'past', 'unknown')),
    marriage_date TEXT,
    divorce_date TEXT,
    added_by TEXT NOT NULL REFERENCES users(id),
    date_added TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS modification_history (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id),
    timestamp TEXT NOT NULL DEFAULT (datetime('now')),
    field TEXT NOT NULL,
    old_value TEXT,
    new_value TEXT
);

CREATE TABLE IF NOT EXISTS user_layouts (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    position_x REAL NOT NULL DEFAULT 0,
    position_y REAL NOT NULL DEFAULT 0,
    collapsed INTEGER NOT NULL DEFAULT 0,
    manually_positioned INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, person_id)
);

CREATE TABLE IF NOT EXISTS user_collapsed_couples (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    couple_key TEXT NOT NULL,
    PRIMARY KEY (user_id, couple_key)
);

CREATE INDEX IF NOT EXISTS idx_persons_first_name  ON persons(first_name);
CREATE INDEX IF NOT EXISTS idx_persons_second_name ON persons(second_name);
CREATE INDEX IF NOT EXISTS idx_persons_third_name  ON persons(third_name);
CREATE INDEX IF NOT EXISTS idx_relationships_a     ON relationships(person_a);
CREATE INDEX IF NOT EXISTS idx_relationships_b     ON relationships(person_b);
CREATE INDEX IF NOT EXISTS idx_history_person      ON modification_history(person_id);
CREATE INDEX IF NOT EXISTS idx_layouts_user        ON user_layouts(user_id);
