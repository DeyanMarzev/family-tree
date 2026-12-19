# Family Tree App — Full Specification

**Project:** tree.deyan.uk  
**Owner:** Deyan (personal family tree)  
**Default Language:** Bulgarian (with English toggle)  

---

## Table of Contents

1. [Architecture Overview](#1-architecture-overview)  
2. [Data Model](#2-data-model)  
3. [User Roles & Authentication](#3-user-roles--authentication)  
4. [Frontend — Phase 1](#4-frontend--phase-1)  
5. [Backend — Phase 2](#5-backend--phase-2)  
6. [Integration — Phase 3](#6-integration--phase-3)  
7. [UI/UX Specification](#7-uiux-specification)  
8. [Internationalisation (i18n)](#8-internationalisation-i18n)  
9. [File Structure](#9-file-structure)  
10. [Deployment](#10-deployment)  

---

## 1. Architecture Overview

```
┌─────────────────────────────────┐
│  Frontend (Cloudflare Pages)    │
│  tree.deyan.uk                  │
│  Vue 3 + Vite + Pinia           │
│  Canvas or SVG for node graph   │
└──────────────┬──────────────────┘
               │ HTTPS (Cloudflare Tunnel)
               ▼
┌─────────────────────────────────┐
│  Backend (Raspberry Pi)         │
│  FastAPI (Python)               │
│  SQLite database                │
│  Photo storage (filesystem)     │
│  api.deyan.uk or tree.deyan.uk  │
│    /api/*                       │
└─────────────────────────────────┘
```

### Tech Stack

| Layer | Technology | Notes |
|-------|-----------|-------|
| Frontend | Vue 3 (Composition API) + Vite | SPA with vue-router. Vite for dev server + build. |
| State management | Pinia | Reactive store for persons, relationships, auth, UI state. |
| Graph rendering | HTML5 Canvas **or** SVG with a lightweight library (e.g. [panzoom](https://github.com/anvaka/panzoom)) | Grasshopper-style node connections. Canvas logic lives outside Vue reactivity for performance. |
| i18n | vue-i18n | Built-in Vue i18n with BG/EN JSON files. |
| Build/Deploy | Vite → static output | `vite build` outputs to `dist/`, deployed to Cloudflare Pages. |
| Backend | Python 3 + FastAPI | Runs on Raspberry Pi |
| Database | SQLite | Single file, easy backup, sufficient for family-scale data |
| Hosting (frontend) | Cloudflare Pages | Static files, free tier |
| Tunnel | Cloudflare Tunnel | Expose Raspberry Pi API without port forwarding |
| Domain | deyan.uk (already owned) | Frontend: tree.deyan.uk, API: tree.deyan.uk/api or api.tree.deyan.uk |

---

## 2. Data Model

### 2.1 Person

Each person is represented as a card/node on the canvas.

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `id` | UUID (string) | Yes | Auto-generated |
| `firstName` | string | Yes | |
| `secondName` | string | No | |
| `thirdName` | string | No | (family/patronymic name) |
| `dob` | string (ISO date or partial, e.g. "1952" or "1952-03") | No | Partial dates allowed for older relatives |
| `dod` | string (ISO date or partial) | No | Date of death — null if alive |
| `placeOfBirth` | string | No | Free text |
| `currentResidence` | string | No | Free text |
| `coordinates` | object `{lat, lng}` | No | GPS coordinates of birthplace or residence |
| `photoUrl` | string | No | Path/URL to primary photo |
| `photos` | array of strings | No | Additional photos |
| `notes` | string | No | Free text, supports markdown |
| `gender` | enum: `"male"` / `"female"` / `"unknown"` | Yes | Used for M/F labels and colour coding |
| `addedBy` | string (user ID) | Auto | Who created this record |
| `dateAdded` | ISO datetime | Auto | When created |
| `modifiedHistory` | array of `{userId, timestamp, field, oldValue, newValue}` | Auto | Full audit trail |
| `positionX` | number | No | Canvas X position (one arrangement shared by everyone — see 2.4) |
| `positionY` | number | No | Canvas Y position |

### 2.2 Relationship

Connections between people. Stored as a separate list, not embedded in person objects.

| Field | Type | Notes |
|-------|------|-------|
| `id` | UUID | |
| `type` | enum: `"partner"` / `"parent-child"` | |
| `personA` | UUID | For `partner`: one partner. For `parent-child`: the **parent**. |
| `personB` | UUID | For `partner`: the other partner. For `parent-child`: the **child**. |
| `status` | enum: `"current"` / `"past"` / `"unknown"` | For partners — allows multiple partners (divorced/remarried). Not used for parent-child. |
| `marriageDate` | string (ISO or partial) | Optional |
| `divorceDate` | string (ISO or partial) | Optional |
| `addedBy` | string | Audit |
| `dateAdded` | ISO datetime | Audit |

**Rules:**
- A person can have multiple `partner` relationships (to represent divorce/remarriage).
- A child always has exactly 0, 1, or 2 `parent-child` relationships (where they are `personB`).
- Siblings are **derived** — they share at least one parent. Not stored explicitly.

### 2.2a Added Dec 2026: dates, parent types, sources, events

- **Dates** (`dob`, `dod`, marriage/end dates, event dates) are `1952`, `1952-03` or `1952-03-14`, optionally prefixed with `ABT`, `BEF` or `AFT` (the GEDCOM forms). The server rejects anything else (`backend/services/dates.py`); the frontend helper is `frontend/src/utils/dates.js`.
- **Parent links** have `parentType`: `birth` (default; missing = birth), `adoptive`, `step` or `foster`. A child can have at most two birth parents and any number of others. Non-birth links are drawn dashed, and the automatic layout places a child under their birth parents.
- **Sources**: `birthSource` and `deathSource` on a person, `source` on a relationship and on each event: free text saying where a fact came from.
- **Places**: `placeOfDeath` on a person, `marriagePlace` on a partner link.
- **Events** (`person_events` table, `/api/events`, and `createEvent`/`updateEvent`/`deleteEvent` in batch saves): `{ type, date, place, note, source }`, where type is `moved`, `burial`, `baptism`, `adoption`, `military`, `education`, `work` or `other`. Changes are listed in the person's history as field `event`. Exports include them under each person's `events`.

### 2.3 User

| Field | Type | Notes |
|-------|------|-------|
| `id` | UUID | |
| `username` | string | Unique |
| `displayName` | string | |
| `role` | enum: `"admin"` / `"editor"` / `"viewer"` | |
| `passwordHash` | string | bcrypt or argon2 |
| `createdAt` | ISO datetime | |

### 2.4 User Layout Preferences

> **Decided (Dec 2026): card positions are shared, not per user.** Everyone sees the same arrangement; admins and editors can move cards, and moves reach other open browsers within a few seconds. Only *collapsed* branches are per user. The shared positions are stored in `user_layouts` under the first admin's account (`canonical_admin_id`); if that admin is deleted or demoted, the positions are handed to the next admin. The table below is the original idea, kept for reference.

Original idea: each user can position nodes/cards differently on the canvas.

| Field | Type | Notes |
|-------|------|-------|
| `userId` | UUID | |
| `personId` | UUID | |
| `positionX` | number | |
| `positionY` | number | |
| `collapsed` | boolean | Whether this node is collapsed for this user |

(Not built this way: see the note above.)

### 2.5 JSON Export/Import Format

The full export is a single JSON file:

```json
{
  "version": "1.0",
  "exportedAt": "2025-03-20T12:00:00Z",
  "exportedBy": "username",
  "persons": [ ... ],
  "relationships": [ ... ],
  "userLayouts": { ... }
}
```

---

## 3. User Roles & Authentication

### 3.1 Roles

| Role | Can View | Can Edit/Add People | Can Delete People | Can Manage Users | Can Export/Import |
|------|----------|--------------------|--------------------|------------------|-------------------|
| Viewer | ✅ | ❌ | ❌ | ❌ | ✅ (export only) |
| Editor | ✅ | ✅ | ❌ | ❌ | ✅ |
| Admin | ✅ | ✅ | ✅ | ✅ | ✅ |

### 3.2 Phase 1 — Fake Auth

- Hardcoded users in a JS config file.
- Login screen with dropdown to pick a user (no password).
- Role is attached to the selected user.
- This lets us test all permission-gated UI without a backend.

```javascript
// stores/auth.js (Pinia store)
export const FAKE_USERS = [
  { id: "1", username: "deyan", displayName: "Деян", role: "admin" },
  { id: "2", username: "viewer1", displayName: "Гост", role: "viewer" },
  { id: "3", username: "editor1", displayName: "Редактор", role: "editor" },
];
```

### 3.3 Phase 3 — Real Auth

- JWT-based authentication.
- Login endpoint on FastAPI returns access token + refresh token.
- Token stored in `httpOnly` cookie or `localStorage`.
- All API calls include `Authorization: Bearer <token>` header.
- Admin can create/edit/delete users via an admin panel.

---

## 4. Frontend — Phase 1

### 4.1 Overview

A single-page application with:
- A full-screen interactive canvas (the tree view).
- A side panel (slides in from the left) for person details.
- A toolbar at the top for search, zoom, theme, language, user, export/import.

### 4.2 Canvas / Tree View

**Node Graph (Grasshopper-style):**
- Each person is a **card** (node) on the canvas.
- Cards are connected with **curved bezier lines** (like Grasshopper/node-based editors).
- Connection types:
  - **Partner line:** horizontal, dashed or a different colour, connecting two partners side by side.
  - **Parent-child line:** vertical, from parent card bottom to child card top.
- Lines connect from specific **slots/ports** on the cards:
  - **F slot** (Father/Partner): right side of card.
  - **M slot** (Mother/Partner): left side of card.
  - **Children slot**: bottom of card.
  - **Parents slot**: top of card.

**Interactions:**
- **Pan:** Click and drag on empty canvas area (or middle mouse button).
- **Zoom:** Mouse scroll wheel or pinch gesture on mobile. Zoom level displayed. Min zoom: 10%, Max zoom: 400%.
- **Select card:** Click on a card → opens detail panel on the left.
- **Move card:** Drag a card to reposition it. The position is shared with everyone (see 2.4).
- **Multi-select:** Shift+click or lasso select to move groups.
- **Collapse/Expand:** Double-click a card to collapse its descendants into a summary badge ("+5 descendants").

**Optional vertical timeline:**
- A subtle vertical ruler on the left side showing years.
- Cards roughly align to their birth year on the Y axis.
- Can be toggled on/off from the toolbar.
- When off, cards are fully free-form positioned.

### 4.3 Person Card (Compact View — on canvas)

```
┌──────────────────────────────┐
│  ● Parents slot (top)        │
│                              │
│   ┌──────┐                   │
│   │ Photo│  Иван Петров      │
│   │(round│  1952 - 2020      │
│   └──────┘                   │
│                              │
│  M ●                    ● F  │
│                              │
│  ● Children slot (bottom)    │
└──────────────────────────────┘
```

- **Rounded corners** (border-radius ~12px).
- **Photo**: circular thumbnail (default silhouette if no photo).
- **Name**: First name + second name (truncated if too long).
- **Dates**: Birth year — death year (or just birth year if alive).
- **M slot**: small circle on the left — connects to mother or female partner.
- **F slot**: small circle on the right — connects to father or male partner.
- **Parents slot**: top centre — line goes up to parent(s).
- **Children slot**: bottom centre — line goes down to child(ren).
- **Colour coding**: subtle background tint — blue for male, pink for female, grey for unknown.
- **Deceased indicator**: slightly dimmed card or a small icon.
- **Card size**: approximately 200×120 px at 100% zoom (responsive to content).

### 4.4 Person Detail Panel (Left Side Panel)

Slides in from the left when a card is clicked. Width: ~350px. Can be closed with X or clicking elsewhere.

**Contents (scrollable):**

1. **Photo** — large circular photo at top. Click to change/upload (editors/admins).
2. **Full name** — First, Second, Third name. Editable fields for editors/admins.
3. **Date of Birth** — Date picker, or free-text for partial dates.
4. **Date of Death** — Same as above, hidden if not applicable.
5. **Place of Birth** — Text input.
6. **Current Residence** — Text input.
7. **Coordinates** — Lat/Lng inputs or "pick on map" button (future).
8. **Gender** — Dropdown: Мъж / Жена / Неизвестен.
9. **Father** — Linked card (clickable, navigates to that person). "Link" button to connect.
10. **Mother** — Same as above.
11. **Partners** — List of partners with status badges (current/past). "Add partner" button.
12. **Children** — List of children (clickable). "Add child" button.
13. **Siblings** — Auto-derived list (read-only, clickable).
14. **Additional Photos** — Gallery grid. Upload button for editors/admins.
15. **Notes** — Text area, supports basic formatting.
16. **Audit Info** — "Added by: Деян on 2025-03-20". Expandable modification history.

**Viewers** see all fields as read-only.  
**Editors** can edit all person data and relationships.  
**Admins** can also delete persons and see full audit history.

### 4.5 Toolbar

Horizontal bar at the top of the screen.

| Element | Description |
|---------|------------|
| **Search** | Text input with autocomplete. Searches by name. Selecting a result pans/zooms to that card and highlights it. |
| **Zoom controls** | `−` and `+` buttons, zoom percentage display, "Fit all" button. |
| **Timeline toggle** | Toggle button to show/hide the vertical year timeline. |
| **Theme** | Dropdown or toggle: Light / Dark. |
| **Language** | Toggle: БГ / EN. |
| **User** | Shows current user name + role badge. Click to switch user (Phase 1) or logout (Phase 3). |
| **Export** | Button → downloads full JSON file. |
| **Import** | Button → file picker for JSON → loads data (with confirmation dialog). |
| **Add Person** | `+` button (editors/admins only) → creates a new blank card at centre of viewport. |

### 4.6 Search

- Instant search as user types (debounced 300ms).
- Searches `firstName`, `secondName`, `thirdName` fields.
- Results appear in a dropdown below the search input (max 10 results).
- Clicking a result: closes dropdown, pans canvas to that card, zooms to 100%, highlights the card with a pulse animation.

### 4.7 Themes

Two themes: **Light** (default) and **Dark**.

Implemented via CSS custom properties:

```css
:root {
  --bg-primary: #f5f5f5;
  --bg-card-male: #e3f2fd;
  --bg-card-female: #fce4ec;
  --bg-card-unknown: #f5f5f5;
  --text-primary: #212121;
  --text-secondary: #757575;
  --connection-line: #9e9e9e;
  --accent: #1976d2;
  --border-radius: 12px;
}

[data-theme="dark"] {
  --bg-primary: #1e1e1e;
  --bg-card-male: #1a237e;
  --bg-card-female: #880e4f;
  --bg-card-unknown: #424242;
  --text-primary: #e0e0e0;
  --text-secondary: #9e9e9e;
  --connection-line: #616161;
  --accent: #64b5f6;
}
```

### 4.8 Local Data Persistence (Phase 1)

Since Phase 1 has no backend:

- All data lives in memory (JavaScript objects).
- **Export:** Serialises all persons, relationships, and user layout positions to JSON and triggers a file download.
- **Import:** User picks a JSON file. App validates the structure, confirms with the user ("This will replace all current data. Continue?"), then loads it.
- On page load, if no data exists, show a welcome screen with options: "Start fresh" or "Import from file".
- Optionally auto-save to `localStorage` as a convenience (but the JSON file is the canonical backup).

### 4.9 Adding/Linking People

**Add a new person:**
1. Click `+` in toolbar.
2. A new blank card appears at viewport centre.
3. Detail panel opens on the left for the user to fill in.

**Link existing people:**
- In the detail panel, under "Father" / "Mother" / "Partners" / "Children", click "Link".
- A modal opens with a search field.
- User types a name, selects from results.
- Relationship is created.

**Add a connected person (shortcut):**
- Right-click on a card → context menu: "Add father", "Add mother", "Add partner", "Add child".
- Creates a new person AND the relationship in one step.
- New card appears next to the clicked card.

---

## 5. Backend — Phase 2

### 5.1 FastAPI Application

Running on the Raspberry Pi, exposed via Cloudflare Tunnel.

**Base URL:** `https://tree.deyan.uk/api` (or `https://api.tree.deyan.uk`)

### 5.2 Database Schema (SQLite)

```sql
CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin', 'editor', 'viewer')),
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE persons (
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
    gender TEXT NOT NULL CHECK(gender IN ('male', 'female', 'unknown')),
    notes TEXT,
    added_by TEXT NOT NULL REFERENCES users(id),
    date_added TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE person_photos (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    photo_url TEXT NOT NULL,
    sort_order INTEGER DEFAULT 0
);

CREATE TABLE relationships (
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

CREATE TABLE modification_history (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id),
    timestamp TEXT NOT NULL DEFAULT (datetime('now')),
    field TEXT NOT NULL,
    old_value TEXT,
    new_value TEXT
);

CREATE TABLE user_layouts (
    user_id TEXT NOT NULL REFERENCES users(id),
    person_id TEXT NOT NULL REFERENCES persons(id),
    position_x REAL NOT NULL,
    position_y REAL NOT NULL,
    collapsed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, person_id)
);
```

### 5.3 API Endpoints

**Authentication:**

| Method | Path | Description | Auth |
|--------|------|-------------|------|
| `POST` | `/api/auth/login` | Login, returns JWT | None |
| `POST` | `/api/auth/refresh` | Refresh token | Refresh token |
| `GET` | `/api/auth/me` | Get current user info | JWT |

**Users (admin only):**

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/users` | List all users |
| `POST` | `/api/users` | Create user |
| `PUT` | `/api/users/{id}` | Update user |
| `DELETE` | `/api/users/{id}` | Delete user |

**Persons:**

| Method | Path | Description | Roles |
|--------|------|-------------|-------|
| `GET` | `/api/persons` | List all persons | All |
| `GET` | `/api/persons/{id}` | Get person detail + relationships | All |
| `POST` | `/api/persons` | Create person | Editor, Admin |
| `PUT` | `/api/persons/{id}` | Update person | Editor, Admin |
| `DELETE` | `/api/persons/{id}` | Delete person + related relationships | Admin |
| `POST` | `/api/persons/{id}/photos` | Upload photo | Editor, Admin |
| `DELETE` | `/api/persons/{id}/photos/{photoId}` | Remove photo | Editor, Admin |

**Relationships:**

| Method | Path | Description | Roles |
|--------|------|-------------|-------|
| `GET` | `/api/relationships` | List all relationships | All |
| `POST` | `/api/relationships` | Create relationship | Editor, Admin |
| `PUT` | `/api/relationships/{id}` | Update relationship | Editor, Admin |
| `DELETE` | `/api/relationships/{id}` | Delete relationship | Admin |

**Layout:**

| Method | Path | Description | Roles |
|--------|------|-------------|-------|
| `GET` | `/api/layouts` | Get current user's layout | All |
| `PUT` | `/api/layouts` | Save current user's layout (batch) | All |

**Export/Import:**

| Method | Path | Description | Roles |
|--------|------|-------------|-------|
| `GET` | `/api/export` | Export full JSON | All |
| `POST` | `/api/import` | Import full JSON (replaces DB) | Admin |

**Search:**

| Method | Path | Description | Roles |
|--------|------|-------------|-------|
| `GET` | `/api/search?q=...` | Search persons by name | All |

### 5.4 Photo Storage

- Photos stored on Raspberry Pi filesystem: `/data/family-tree/photos/{personId}/{filename}`.
- FastAPI serves them as static files or via a `/api/photos/{personId}/{filename}` endpoint.
- Max file size: 10MB per photo.
- Accepted formats: JPEG, PNG, WebP.
- Thumbnails auto-generated on upload (150×150px) for card display.

---

## 6. Integration — Phase 3

### 6.1 Migration Steps

1. Replace fake auth module with real JWT auth (login screen with username/password).
2. Replace in-memory data store with API calls.
3. Replace local photo references with API photo URLs.
4. Add loading states and error handling for all API calls.
5. Add auto-save for layout changes (debounced PUT to `/api/layouts`).
6. Add real-time or polling sync if multiple users are editing simultaneously (optional — probably not needed for a family project).

### 6.2 API Service Layer

Create an abstraction in the frontend that the Pinia stores call:

```javascript
// services/api.js
const API_BASE = '/api'; // proxied to Raspberry Pi via Cloudflare Tunnel

export const api = {
  async getPersons() { /* GET /api/persons */ },
  async createPerson(data) { /* POST /api/persons */ },
  async updatePerson(id, data) { /* PUT /api/persons/{id} */ },
  // ... etc
};
```

In Phase 1, this module returns data from the Pinia `family` store (in-memory).  
In Phase 3, it makes real HTTP requests. The Pinia stores call `api.*` methods and update reactive state with the results — components stay unchanged.

### 6.3 Cloudflare Tunnel Configuration

On the Raspberry Pi:

```yaml
# ~/.cloudflared/config.yml
tunnel: <tunnel-id>
credentials-file: /home/pi/.cloudflared/<tunnel-id>.json

ingress:
  - hostname: tree.deyan.uk
    path: /api/*
    service: http://localhost:8000
  - hostname: tree.deyan.uk
    service: http_status:404
```

Frontend is served by Cloudflare Pages on tree.deyan.uk.  
API requests to tree.deyan.uk/api/* are routed through the tunnel to the Pi.

---

## 7. UI/UX Specification

### 7.1 Layout

```
┌──────────────────────────────────────────────────────────────┐
│  🔍 Search...  │ − ◯ + │ 100% │ Fit │ ⏐Timeline│ 🌙│БГ│👤│ ⬇ ⬆ │ + │
├─────────┬────────────────────────────────────────────────────┤
│         │                                                    │
│ Detail  │              Canvas / Tree View                    │
│ Panel   │                                                    │
│ (when   │     ┌────────┐        ┌────────┐                   │
│  open)  │     │ Person │────────│ Person │                   │
│         │     └───┬────┘        └────────┘                   │
│         │         │                                          │
│         │     ┌───┴────┐                                     │
│         │     │ Child  │                                     │
│         │     └────────┘                                     │
│         │                                                    │
└─────────┴────────────────────────────────────────────────────┘
```

### 7.2 Responsive Behaviour

- **Desktop (>1024px):** Side panel slides in from left, canvas adjusts.
- **Tablet (768–1024px):** Side panel overlays the canvas as a sheet.
- **Mobile (<768px):** Side panel takes full screen. Canvas is full screen when panel is closed. Pinch-to-zoom.

### 7.3 Connection Lines

- **Bezier curves** (not straight lines).
- Line colour matches `--connection-line` CSS variable.
- Partner lines: **dashed**, horizontal.
- Parent-child lines: **solid**, mostly vertical.
- Hover over a line: highlight it + both connected cards.
- Line thickness: 2px at 100% zoom.

### 7.4 Animations

- Card select: subtle scale-up (1.02×) + box shadow increase.
- Panel open/close: slide with 200ms ease-out.
- Search result focus: smooth pan + gentle pulse on target card.
- Theme switch: 300ms CSS transition on colours.

### 7.5 Context Menu (Right-Click)

On a card:
- Добави баща (Add father)
- Добави майка (Add mother)
- Добави партньор (Add partner)
- Добави дете (Add child)
- Изтрий (Delete) — admin only, with confirmation
- Свий/Разгъни (Collapse/Expand)

On empty canvas:
- Добави нов човек (Add new person)
- Побери всички (Fit all)
- Запази JSON (Export JSON)

---

## 8. Internationalisation (i18n)

### 8.1 Approach

Use `vue-i18n` (v9) with JSON message files. Integrates natively with Vue templates via `$t('key')`.

```javascript
// i18n/index.js
import { createI18n } from 'vue-i18n'
import bg from './bg.json'
import en from './en.json'

export const i18n = createI18n({
  locale: localStorage.getItem('locale') || 'bg',
  fallbackLocale: 'en',
  messages: { bg, en }
})
```

Usage in templates:
```html
<label>{{ $t('detail.firstName') }}</label>
<button>{{ $t('toolbar.export') }}</button>
```

### 8.2 Sample Keys

```json
{
  "app.title": "Семейно дърво",
  "toolbar.search": "Търсене...",
  "toolbar.addPerson": "Добави човек",
  "toolbar.export": "Запази JSON",
  "toolbar.import": "Зареди JSON",
  "toolbar.fitAll": "Побери всички",
  "toolbar.timeline": "Времева линия",
  "card.father": "Б",
  "card.mother": "М",
  "detail.firstName": "Първо име",
  "detail.secondName": "Презиме",
  "detail.thirdName": "Фамилия",
  "detail.dob": "Дата на раждане",
  "detail.dod": "Дата на смърт",
  "detail.placeOfBirth": "Място на раждане",
  "detail.currentResidence": "Настоящ адрес",
  "detail.gender": "Пол",
  "detail.gender.male": "Мъж",
  "detail.gender.female": "Жена",
  "detail.gender.unknown": "Неизвестен",
  "detail.father": "Баща",
  "detail.mother": "Майка",
  "detail.partners": "Партньори",
  "detail.children": "Деца",
  "detail.siblings": "Братя и сестри",
  "detail.notes": "Бележки",
  "detail.photos": "Снимки",
  "detail.addedBy": "Добавен от",
  "detail.history": "История на промените",
  "roles.admin": "Админ",
  "roles.editor": "Редактор",
  "roles.viewer": "Наблюдател",
  "dialog.confirmDelete": "Сигурни ли сте, че искате да изтриете {name}?",
  "dialog.confirmImport": "Това ще замени всички текущи данни. Продължи?",
  "context.addFather": "Добави баща",
  "context.addMother": "Добави майка",
  "context.addPartner": "Добави партньор",
  "context.addChild": "Добави дете",
  "context.delete": "Изтрий",
  "context.collapse": "Свий",
  "context.expand": "Разгъни",
  "theme.light": "Светла",
  "theme.dark": "Тъмна"
}
```

The English version mirrors this with English values. The `card.father` / `card.mother` labels on compact cards would be "F" / "M" in English and "Б" / "М" in Bulgarian.

### 8.3 Language Switching

- Default: Bulgarian.
- Toggle in toolbar switches instantly (no page reload).
- Preference saved in `localStorage`.

---

## 9. File Structure

### 9.1 Frontend (Vue 3 + Vite → Cloudflare Pages)

```
/frontend
├── index.html                     # Vite entry point
├── vite.config.js                 # Vite configuration
├── package.json
├── public/
│   └── favicon.ico
├── src/
│   ├── main.js                    # Vue app creation, plugin registration
│   ├── App.vue                    # Root component (layout shell)
│   ├── router/
│   │   └── index.js               # vue-router (login, main tree view)
│   ├── stores/                    # Pinia stores
│   │   ├── auth.js                # Current user, role, fake users (Phase 1) / JWT (Phase 3)
│   │   ├── family.js              # Persons + relationships (in-memory Phase 1, API Phase 3)
│   │   ├── layout.js              # Shared card positions, per-user collapsed state
│   │   └── ui.js                  # Theme, language, panel open/closed, selected person
│   ├── composables/               # Shared Vue composition functions
│   │   ├── useCanvas.js           # Pan/zoom/render logic (wraps non-reactive canvas engine)
│   │   ├── useSearch.js           # Search with debounce
│   │   └── useExportImport.js     # JSON export/import helpers
│   ├── services/
│   │   └── api.js                 # Data access layer (local in Phase 1, HTTP in Phase 3)
│   ├── components/
│   │   ├── TreeCanvas.vue         # Full-screen canvas wrapper (mounts canvas engine)
│   │   ├── PersonCard.vue         # Compact card rendered on canvas (or as SVG/HTML overlay)
│   │   ├── DetailPanel.vue        # Left slide-in panel with all person fields
│   │   ├── DetailField.vue        # Reusable editable/read-only field
│   │   ├── PersonLink.vue         # Clickable linked person (father, mother, child, etc.)
│   │   ├── PhotoGallery.vue       # Photo grid + upload
│   │   ├── AppToolbar.vue         # Top toolbar (search, zoom, theme, lang, user, export)
│   │   ├── SearchBar.vue          # Search input + autocomplete dropdown
│   │   ├── ContextMenu.vue        # Right-click menu
│   │   ├── LinkPersonModal.vue    # Modal to search and link an existing person
│   │   ├── ConfirmDialog.vue      # Reusable confirmation dialog
│   │   ├── LoginScreen.vue        # User picker (Phase 1) / login form (Phase 3)
│   │   ├── WelcomeScreen.vue      # First-run: "Start fresh" or "Import"
│   │   └── AuditHistory.vue       # Expandable modification log
│   ├── canvas/                    # Pure JS canvas engine (NOT Vue-reactive for performance)
│   │   ├── engine.js              # Main render loop, pan/zoom state, hit testing
│   │   ├── cardRenderer.js        # Draws person cards on canvas
│   │   ├── connectionRenderer.js  # Draws bezier connection lines
│   │   ├── layout.js              # Auto-layout helpers, timeline alignment
│   │   └── interaction.js         # Drag, select, multi-select, collapse handlers
│   ├── i18n/
│   │   ├── index.js               # vue-i18n setup
│   │   ├── bg.json                # Bulgarian translations
│   │   └── en.json                # English translations
│   ├── styles/
│   │   ├── variables.css          # CSS custom properties / themes
│   │   ├── global.css             # Base styles, fonts
│   │   ├── canvas.css             # Canvas container styles
│   │   ├── panel.css              # Detail panel styles
│   │   ├── toolbar.css            # Toolbar styles
│   │   └── responsive.css         # Mobile/tablet breakpoints
│   └── assets/
│       ├── default-avatar.svg     # Silhouette for cards without photos
│       └── icons/                 # UI icons (SVG)
└── dist/                          # Vite build output → deployed to Cloudflare Pages
```

**Key architectural decision:** The `canvas/` directory contains a **pure JavaScript rendering engine** that is intentionally kept outside Vue's reactivity system. Vue components communicate with it via the `useCanvas` composable. This avoids performance issues from Vue tracking thousands of reactive canvas objects during pan/zoom/drag. The Pinia stores are the single source of truth; the canvas engine reads from them and emits events back.

### 9.2 Backend (Raspberry Pi)

```
/backend
├── main.py                  # FastAPI app entry point
├── requirements.txt         # Python dependencies
├── database.py              # SQLite connection + migrations
├── models.py                # Pydantic models
├── routers/
│   ├── auth.py              # Login, refresh, me
│   ├── users.py             # User CRUD (admin)
│   ├── persons.py           # Person CRUD
│   ├── relationships.py     # Relationship CRUD
│   ├── layouts.py           # User layout preferences
│   ├── photos.py            # Photo upload/serve
│   ├── export_import.py     # Full JSON export/import
│   └── search.py            # Search endpoint
├── auth_utils.py            # JWT creation/validation, password hashing
├── middleware.py             # CORS, auth middleware
├── config.py                # Settings (DB path, photo dir, secret key)
├── data/
│   ├── family_tree.db       # SQLite database file
│   └── photos/              # Uploaded photos
└── tests/
    └── ...
```

---

## 10. Deployment

### 10.1 Phase 1 — Frontend Only

1. Scaffold project: `npm create vite@latest frontend -- --template vue`.
2. Install dependencies: `pinia`, `vue-router`, `vue-i18n`.
3. Push to GitHub repo connected to Cloudflare Pages.
4. Cloudflare Pages build settings: Build command = `npm run build`, Output directory = `dist`.
5. Configure custom domain `tree.deyan.uk` in Cloudflare Pages.
6. All data is local (in-browser Pinia stores). No backend needed.

### 10.2 Phase 2 — Backend Setup

1. Install Python 3.11+ on Raspberry Pi.
2. Set up virtual environment, install FastAPI + uvicorn + dependencies.
3. Run: `uvicorn main:app --host 0.0.0.0 --port 8000`.
4. Set up as a systemd service for auto-start.
5. Install and configure `cloudflared` tunnel to expose port 8000.

### 10.3 Phase 3 — Connect

1. Configure Cloudflare Tunnel to route `/api/*` to Raspberry Pi.
2. Update frontend `store.js` to use real API calls.
3. Replace fake auth with JWT login form.
4. Test end-to-end.

---

## Phase Milestones & Checklist

### Phase 1 — Frontend ✨

- [ ] Project scaffolding and file structure
- [ ] CSS variables, themes (light/dark)
- [ ] i18n system (BG default, EN toggle)
- [ ] Canvas with pan and zoom
- [ ] Person card rendering (compact view)
- [ ] Bezier connection lines between cards
- [ ] Connection slots (F, M, Parents, Children)
- [ ] Detail panel (slide-in from left)
- [ ] All person fields editable in panel
- [ ] Fake auth with user/role switching
- [ ] Role-based UI (viewer can't edit, etc.)
- [ ] Search with autocomplete
- [ ] Context menu (right-click)
- [ ] Add/link people
- [ ] Collapse/expand nodes
- [ ] JSON export
- [ ] JSON import with validation
- [ ] Vertical timeline (toggle)
- [ ] Responsive design (mobile/tablet)
- [ ] Sample data for testing (5–10 family members)

### Phase 2 — Backend 🖥️

- [ ] FastAPI project setup
- [ ] SQLite schema + migrations
- [ ] All CRUD endpoints (persons, relationships, users, layouts)
- [ ] JWT authentication
- [ ] Photo upload + thumbnail generation
- [ ] Export/import endpoints
- [ ] Search endpoint
- [ ] CORS configuration
- [ ] Systemd service on Raspberry Pi
- [ ] Cloudflare Tunnel configuration

### Phase 3 — Integration 🔗

- [ ] Replace fake auth with JWT login
- [ ] Replace in-memory store with API calls
- [ ] Wire up photo upload
- [ ] Layout auto-save
- [ ] Error handling and loading states
- [ ] End-to-end testing
- [ ] Admin panel for user management
