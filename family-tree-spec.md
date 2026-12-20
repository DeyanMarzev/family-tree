# Family Tree App — How It Works

This describes the app as it is (December 2026). The original planning spec, with its phases and checklists, is in the git history (before this file was rewritten).

Related guides:
- [LOCAL_TESTING.md](LOCAL_TESTING.md): run the app and its tests on this PC
- [backend/InstructionForPi.md](backend/InstructionForPi.md): the Pi set-up, backups, restore
- [UPDATE-LIVE-SITE.md](UPDATE-LIVE-SITE.md): how the live site was moved to GitHub, and how to update it
- [TODO.md](TODO.md): what's next

---

## 1. Overview

```
 Browser ── https://tree.deyan.uk ──► Cloudflare Pages (the website: static files,
    │                                  built from GitHub main on every push)
    │
    └──── https://api.deyan.uk/api ──► Cloudflare Tunnel ──► Raspberry Pi
                                                            uvicorn on 127.0.0.1:8000
                                                            FastAPI + SQLite + photo files
```

| Part | Technology | Where |
|------|-----------|-------|
| Website | Vue 3 (Composition API), Vite, Pinia, vue-i18n (bg/en), HTML canvas for the tree | `frontend/` |
| Server | Python 3, FastAPI, SQLite (WAL mode), Pillow for photos | `backend/` |
| Website hosting | Cloudflare Pages project `familytree`, root `frontend`, `npm run build`, output `dist`, `NODE_VERSION=22` | |
| Server hosting | Raspberry Pi, systemd `family-tree.service`, code in `/home/familytree/FamilyTree` (git clone), data in `/data/family-tree` | |
| Backups | systemd `family-tree-backup.timer`, Sundays 03:30, to the SSD at `/mnt/ssd/family-tree/backups` | |

The website gets the server's address from `frontend/.env` (`VITE_API_URL`). The server only accepts browser requests from the origins in `CORS_ORIGINS`.

---

## 2. Data

Field names are the same in the server's API, the website's stores and the export file. The database uses the same names in snake_case (`secondName` ↔ `second_name`).

### 2.1 Person

| Field | Notes |
|-------|-------|
| `id` | 32 hex characters, made by the server (or by the website for people added in an admin's draft) |
| `firstName` | required |
| `secondName` | father's name |
| `thirdName` | family name |
| `displayName` | optional; shown instead of the built name |
| `gender` | `male` / `female` / `unknown` (card colour) |
| `dob`, `dod` | dates, see 2.4 |
| `deceased` | true when they have died, even without a known date |
| `placeOfBirth`, `placeOfDeath`, `currentResidence` | free text |
| `coordinates` | `{ lat, lng }` in the API (`coordinatesLat`/`coordinatesLng` when saving); shown as a map link (the field is hidden in the detail panel since Dec 2026; stored values are kept and saved back unchanged) |
| `birthSource`, `deathSource` | free text: where the fact came from |
| `notes` | a small, safe Markdown subset (bold, italic, code, links, headings, lists) |
| `photoUrl`, `photos` | profile photo and gallery; see 2.6 |
| `events` | list, see 2.3 |
| `addedBy`, `dateAdded`, `modifiedHistory` | set by the server; the history lists each field change with who and when |

### 2.2 Relationship

| Field | Notes |
|-------|-------|
| `type` | `partner` or `parent-child` |
| `personA`, `personB` | partners; or for `parent-child`, A is the parent and B the child |
| `status` | partners only: `current` / `past` / `unknown` |
| `marriageDate`, `divorceDate`, `marriagePlace` | partners only |
| `parentType` | parent links only: `birth` (missing = birth), `adoptive`, `step`, `foster` |
| `source` | free text |

Rules (checked by the server and by the website):
- A child has at most **two birth parents**, and any number of adoptive, step or foster parents. A third parent link starts as `step`.
- No one can be their own ancestor (no loops), and no duplicate links.
- Several partners are allowed (remarriage); siblings aren't stored, they're worked out from shared parents.

### 2.3 Events

`{ id, type, date, place, note, source }` on a person, where `type` is `moved`, `burial`, `baptism`, `adoption`, `military`, `education`, `work` or `other`. Shown in date order. Stored in `person_events`; changes appear in the person's history as field `event`.

### 2.4 Dates

`1952`, `1952-03` or `1952-03-14`, optionally starting with `ABT ` (about), `BEF ` (before) or `AFT ` (after), the GEDCOM forms. The server refuses anything else and impossible days (`backend/services/dates.py`). The website's date input builds only these forms (`frontend/src/utils/dates.js`).

An end before a start (death before birth, divorce before marriage) is refused, unless either date is approximate or they're within the same less precise period (e.g. `1950` and `1950-05-01`).

### 2.5 Users and roles

| Role | Can |
|------|-----|
| viewer | see everything, collapse branches for themselves, export |
| editor | also add and edit people, links and events, and move cards; changes save straight away |
| admin | also delete people and links, import, download a full backup, manage users. An admin's changes are a **draft** until they press Save (see 3.3) |

Users are only created by an admin (⚙ Admin Settings), or the first one with `backend/scripts/seed_admin.py`. Passwords are stored as bcrypt hashes.

### 2.6 Photos

Uploaded photos (max 10 MB) are re-encoded as JPEG with a 150×150 thumbnail, stored under `PHOTO_DIR/<personId>/`. They are only served to logged-in users: the website adds a short-lived photo pass to the image address.

### 2.7 Card positions

Each person has a hand-placed position for the **Free** layout (3.1: `x`, `y`, `dy`) and, if their card was dragged in the **Rows** layout, how far it was moved from its automatic place (`rx`, `ry`; columns `row_dx`, `row_dy`, added Dec 2026, so the Pi needs the new code before a website that sends them). Everyone sees the **same arrangement**. Positions are stored in `user_layouts` under the first admin's account; if that admin is deleted or demoted, they move to the next admin. Collapsed branches are per user. Admins and editors move cards (🔒 toggle); viewers' positions are ignored. A save that leaves out `rx`/`ry` (an older website) keeps the stored Rows offsets.

### 2.8 Export file

```json
{
  "version": "1.0",
  "exportedAt": "2026-12-19T12:00:00+00:00",
  "exportedBy": "username",
  "persons": [ { ...person fields, "events": [...], "photos": [...], "modifiedHistory": [...] } ],
  "relationships": [ ... ],
  "userLayouts": { "<userId>": { "positions": {...}, "collapsed": [...], "manuallyPositioned": [...], "collapsedCouples": [...] } }
}
```

Import (admins) checks the whole file first (dates, types, birth-parent limit, links to missing people) and replaces everything in one transaction, after saving a copy of the database (`BACKUP_DIR`, newest 10 kept). The **full backup** (⚙ Admin Settings) is a zip of the export plus all photo files; `backend/scripts/restore_backup.py` restores one.

---

## 3. The website

### 3.1 The tree (canvas)

The tree is shown in the **Rows** layout. The older **Free** layout is still in the code but no longer offered: its toolbar button (Rows / Free) was removed in Dec 2026, once cards could be moved in Rows.

- **Rows** (`canvas/rowLayout.js`, `rowConnections.js`): worked out automatically every time; only cards moved by hand are stored (see below).
  - One row per generation. A person's row comes from their relatives (a child one row below their parents, partners in the same row), so a side of the family with more recorded ancestors doesn't push the other out of line. Whole branches of ancestors (or descendants) then move together to close any row a line would skip; only where two lines of the family genuinely disagree (for example a marriage across generations) does a line still skip a row, going through the gaps between cards.
  - Couples (and anyone with several partners, who stands between them) stay together. Children are centred under their parents, siblings in birth order. Rows are ordered to keep lines from crossing, and the partner whose parents are in the tree sits on their side.
  - Lines: a trunk from the couple, a bar just above the children's row, a short drop to each child. Bars in the same gap are put at different heights so none run along each other, choosing the heights where the fewest lines cross another family's bar. A line that has to skip a row goes through the gaps between cards, never between two partners (where their line and fold button are); children in different rows each get their own line. Former partners (status "Separated / divorced") have a dashed grey line.
  - Compact cards: a gender stripe, photo or initials, name, years and birthplace. Below 60% zoom only the name (large), below 16% just the coloured block. Deceased people have a slightly grey card.
  - Selecting one person keeps them, their partners, ancestors and descendants bright (lines to them in the accent colour) and fades the rest.
  - **Focus on one family** (right-click → "Show only this family", or "Family" in the detail panel; everyone): only that person's blood family is shown: their ancestors up to grandparents, and everyone descended from those (parents, grandparents, aunts and uncles, brothers and sisters, nieces, first cousins, their own children and grandchildren), plus the partners of all of them and the other parents of their children. − / + on the bar reach one generation closer or further back (from parents only, up to as far as the tree goes for that person); it starts at grandparents each time. Adding + father / + mother above the top of the shown family reaches back far enough to show the new person. Everyone else is hidden where they stand, so no card moves; a bar at the top names the family, and "Show everyone" or Esc goes back to the whole tree, centred on that person. Searching for someone outside the family also goes back. It is only for that browser tab and saves nothing. For editors and admins, dashed **+** buttons add relatives in one click: + father / + mother above anyone in the blood family missing that parent, + child under each couple (linked to both), + partner / + child under anyone without a partner. People added while focused stay shown. `canvas/rowLayout.js` `familyOf`, `addButtonsFor`.
  - Collapsing a couple only hides what is below it: the layout always includes everyone, so no other card moves.
  - **Moving cards** (admins and editors, after turning off 🔒): a card can be dragged anywhere and stays there for everyone; the automatic layout underneath doesn't change, so nothing else moves. What is stored is how far it was moved from its automatic place, so if the family changes the card moves with its place. Lines are redrawn to reach moved cards: a couple at different heights get a stepped line, and a child dragged up level with or above their parents gets an elbow line. While dragging, the card snaps to other cards' rows and columns and back to its own place (Ctrl stops snapping); Alt+drag moves a branch; undo/redo; right-click → reset position / reset branch puts cards back in their automatic place. An editor's moves save straight away, an admin's with Save.
- **Free** (not offered, kept in the code): the earlier layout, described in the rest of this section.

- Cards: round photo, name, years (`~1952` about, `<1952` before, `>1952` after). Colour by gender; dimmed if deceased.
- Partners side by side with a line; children hang from the middle of the couple. Adoptive, step and foster links are dashed.
- The **−/+** circle on a couple's line collapses their descendants (per user).
- Pan by dragging, zoom with the wheel or pinch (10%–400%), **Fit all**. Click a card to open the detail panel.
- Cards sit at a height set by their birth year (partners share one), plus however far they've been dragged up or down. The year lines that could be drawn across the tree are switched off; their toolbar button was removed in Dec 2026.
- **Arranging (admins and editors)**: turn off 🔒, then drag cards; Alt+drag moves a branch; Ctrl stops snapping; undo/redo.
- **Auto-arrange** (`canvas/layout.js`) places couples side by side and children one row lower, centred under their birth parents. New cards without a saved position go there, and right-click → reset position / reset branch moves cards back to it.
- Right-click menu (on phones and tablets: hold a finger on a card or on empty canvas for half a second): add father / mother / partner / child, link existing people, reset positions, delete. It moves up or left to stay on screen, and its rows are finger-sized on touch screens.
- **How are we related?** (everyone): right-click (or long-press) a card → "How are they related to…", then tap the second person or find them with search; with two cards selected, the menu asks about those two directly. A bar at the top says it in a sentence ("Cara е правнучка на George", "Walt is Tom's father-in-law") with the chain of people underneath; the chain is lit on the tree and everyone else fades, people folded away are shown, and the view fits the chain. ⇄ swaps the two, ✕ or Esc closes. Blood relatives are named through their closest shared ancestor (birth and adoptive parents count): parents and grandparents to any depth, children and grandchildren, brothers and sisters (half when only one parent is shared), чичо / вуйчо / леля, nephews and nieces, cousins by degree; anything else names the person in between ("Gus is the brother of George, Tom's grandfather"). Anyone else is reached by the chain with the fewest steps that each take one word (partner, a one-word blood relative, a recorded step / foster parent), naming each person on the way: "Wes is the brother-in-law of Tom, Carl's cousin"; "Eve е бивша съпруга на Dan, брата на Alice, бабата на Cara". A current marriage next to a blood step becomes one word where there is one (stepmother, son-in-law, свекърва / тъща, девер / зълва / шурей / балдъза). Chains longer than six steps just say "related by marriage". It saves nothing. `utils/kinship.js`.
- Right-click selects the card without opening the details panel, and keeps a multi-selection that includes it.
- A card without a name reads "Без име" / "No name yet". A newly added person opens in the detail panel with the cursor in the first-name field.

### 3.2 Detail panel

Names, gender, birth (date, place, source), death (deceased, date, place, source), residence, coordinates (hidden for now), parents (with their type), partners (status, dates, place, source), children, siblings, events, photos, notes, and the change history. Viewers see it read-only.

### 3.3 Saving and other people's changes

- **Editors** save each change straight away. Only the changed fields are sent, with the values they started from (`base`); if someone else changed the same field in the meantime, the server answers 412 and the panel shows their value.
- **Admins** collect changes in a draft: the toolbar's Save sends them all in one request (`POST /api/changes`), applied together or not at all. Discard throws them away. The draft is kept in the browser (IndexedDB), so it survives closing the tab.
- **Live updates**: the server keeps a change counter (`GET /api/revision`). Every open browser checks it every 8 seconds (and when the tab comes back into view) and reloads the tree when it has moved. An admin's draft is replayed on top; a field both changed appears in the conflict bar (keep mine / use theirs), and Save waits until each is decided.

### 3.4 Other

- Toolbar: add person, search, zoom, 🔒, undo/redo, Save/Discard, and a **⋯** menu with the rest (who is logged in, theme, language, export, import, admin settings, log out). On phones the search box shrinks so everything stays on screen.
- Search (toolbar): by first, second, third or display name; picking a result pans to the card.
- Light/dark theme and Bulgarian/English, remembered in the browser. Both themes (`styles/variables.css`) are checked against WCAG AA: text at least 4.5:1 on its background, lines and input borders at least 3:1. Dark mode is a warm charcoal where text is at least 6:1 and card borders also reach 3:1. Solid buttons use `--accent-fill` / `--danger-fill` with white text; `--accent` / `--danger` are for text, lines and highlights. How much cards and lines fade when someone is selected comes from the theme (`--fade-card`, `--fade-line`) so other names stay readable (about 3.3:1).
- Export (everyone) downloads the JSON file in 2.8.

---

## 4. The server

### 4.1 API (all under `/api`)

| Endpoint | Who | What |
|----------|-----|------|
| `POST /auth/login`, `/auth/refresh`, `/auth/logout`, `GET /auth/me`, `/auth/photo-token` | | login, sessions, photo pass |
| `GET /persons`, `/persons/{id}`, `/persons/{id}/history` | all | people (with photos and events) |
| `POST /persons`, `PUT /persons/{id}` | editor, admin | add, change (`base` for clash checks) |
| `DELETE /persons/{id}` | admin | |
| `POST /persons/{id}/profile-photo`, `/persons/{id}/photos`, `DELETE …/photos/{photoId}` | editor, admin | photos |
| `GET /photos/{personId}/{file}` | all | photo files (photo pass needed) |
| `GET /relationships`; `POST`, `PUT /relationships/{id}` | all; editor, admin | links |
| `DELETE /relationships/{id}` | admin | |
| `POST /events`, `PUT`, `DELETE /events/{id}` | editor, admin | events |
| `POST /changes` | admin | a draft, applied in one transaction |
| `GET`, `PUT /layouts` | all | positions and collapsed branches |
| `GET /search?q=` | all | name search |
| `GET /revision` | all | change counter |
| `GET /export` | all | JSON export |
| `GET /backup`, `POST /import` | admin | full backup zip, import |
| `GET`, `POST /users`, `PUT`, `DELETE /users/{id}` | admin | user management |

### 4.2 Login and sessions

- Login gives a 24-hour access token and a 30-day refresh token, tied to a session row on the server. Logging out, a password change or deleting the user ends their sessions there.
- After 5 wrong passwords for a username, or 20 from one address, logins are refused for 15 minutes.
- `SECRET_KEY` must be set; the server won't start with the example value.

### 4.3 Database

SQLite in WAL mode at `DB_PATH`. `backend/migrations/*.sql` run on every start (all `IF NOT EXISTS`); columns added later are listed in `_COLUMN_UPGRADES` in `backend/database.py`. Triggers bump the change counter in `meta` on every change to people, links, photos and events.

### 4.4 Settings

In `backend/.env` (see `backend/.env.example`): `SECRET_KEY`, `DB_PATH`, `PHOTO_DIR`, `CORS_ORIGINS`, token lifetimes, login limits, `BACKUP_DIR`, and the scheduled backup's `SCHEDULED_BACKUP_*`, `BACKUP_RCLONE_*` and `BACKUP_HEALTHCHECK_URL`.

---

## 5. Code layout

```
frontend/
  src/
    canvas/       engine.js (drawing, pan/zoom, dragging, timeline), cardRenderer.js,
                  rowLayout.js + rowConnections.js (Rows layout and its lines),
                  connectionRenderer.js (Free layout lines, collapse), layout.js (auto-arrange)
    components/   toolbar, detail panel and its parts, dialogs, conflict bar, login
    stores/       family.js (people, links, events; loading and saving),
                  changes.js (admin draft, live updates, conflicts),
                  layout.js (positions), auth.js, ui.js
    composables/  search, export/import, canvas glue
    services/     api.js (requests, token refresh), draftStorage.js, photoAccess.js
    utils/        dates.js, markdown.js, coordinates.js, fieldLabels.js
    i18n/         bg.json, en.json
  tests/          Vitest tests (npm test); tests/mocks stands in for the server
backend/
  main.py, config.py, database.py
  routers/        one file per API area (4.1)
  services/       tree_service.py (rules), dates.py, history, export/import,
                  backups, photos, auth, sessions, login limits
  migrations/     SQL run at start-up
  scripts/        seed_admin.py, backup_job.py, restore_backup.py
  tests/          pytest tests
```

## 6. Checks

| Command | Where | What |
|---------|-------|------|
| `npm test` | `frontend/` | website tests: dates, notes, coordinates, layout and line drawing, loading/saving, the admin draft and conflicts |
| `npm run lint` | `frontend/` | ESLint: likely mistakes (unused or undefined names, Vue template errors) |
| `npm run build` | `frontend/` | the same build Cloudflare runs |
| `python -m pytest -q` | `backend/` (WSL) | server tests, on a temporary database |
