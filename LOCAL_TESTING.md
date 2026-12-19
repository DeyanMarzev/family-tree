# Running the Family Tree locally

These steps run the whole app on your own computer, with a separate test database. Nothing you do here touches the Raspberry Pi or the live site.

- **Backend** (Python/FastAPI) runs in **WSL** on http://localhost:8000
- **Frontend** (Vue/Vite) runs in **Windows PowerShell** on http://localhost:5173

> Why two terminals? The frontend's `node_modules` was installed from Windows, so it only runs from Windows. The backend runs in WSL.

---

## One-time setup

### 1. Backend Python environment (WSL)

The environment lives in your Linux home folder (`~/.venvs/familytree`). Environments created on `/mnt/c` are slow and can end up without `pip`.

```bash
sudo apt install python3.12-venv
python3 -m venv ~/.venvs/familytree
cd /mnt/c/Users/DM/source/repos/FamilyTree/backend
~/.venvs/familytree/bin/pip install -r requirements.txt
```

`requirements.txt` pins `bcrypt==4.0.1`: newer bcrypt versions don't work with passlib 1.7.4, and logging in fails.

If `~/.venvs/familytree/bin/pip` doesn't exist, run `~/.venvs/familytree/bin/python -m ensurepip --upgrade`.

### 2. Settings files (already created)

`backend/.env` uses a throwaway local database:

```env
SECRET_KEY=local-dev-secret
DB_PATH=./local-data/family.db
PHOTO_DIR=./local-data/photos
CORS_ORIGINS=["http://localhost:5173"]
```

`frontend/.env.localtest` points the frontend at the local backend:

```env
VITE_API_URL=http://localhost:8000/api
```

A short key like this is fine locally: the backend only prints a warning. With no key at all it refuses to start.

> Never copy `backend/.env` to the Pi. The Pi has its own `.env` with the real secret key and `/data/family-tree` paths.

### 3. Create a local admin user (WSL)

```bash
cd /mnt/c/Users/DM/source/repos/FamilyTree/backend
~/.venvs/familytree/bin/python scripts/seed_admin.py --username admin --password secret123 --display-name "Admin"
```

Run this again after deleting `local-data/`, otherwise login fails with "Invalid credentials".

---

## Every time

**Terminal 1: backend (WSL)**

```bash
cd /mnt/c/Users/DM/source/repos/FamilyTree/backend
~/.venvs/familytree/bin/uvicorn main:app --reload --port 8000
```

Leave it running. `--reload` restarts it automatically when backend code changes. The API docs are at http://localhost:8000/api/docs.

**Terminal 2: frontend (Windows PowerShell)**

```powershell
cd C:\Users\DM\source\repos\FamilyTree\frontend
npx vite --mode localtest
```

> Use `--mode localtest`, **not** `npm run dev`. `npm run dev` uses `.env.development.local`, which points at the Raspberry Pi, so you'd be testing against your real data.

Then open **http://localhost:5173** and log in as `admin` / `secret123`.

---

## Testing with your real tree

1. On the live site, click **↓ Export** and save the `.json` file.
2. Locally, as `admin`, click **↑ Import** and choose that file.

Everything you then do stays in your local test database.

## Starting again with an empty database

Stop the backend (Ctrl+C), delete `backend/local-data/`, run the `seed_admin.py` step again, then start the backend.

## Running the automated backend tests (WSL)

```bash
cd /mnt/c/Users/DM/source/repos/FamilyTree/backend
~/.venvs/familytree/bin/python -m pytest -q
```

The tests use their own in-memory database and don't touch `local-data/`.

## Running the website checks (PowerShell, in `frontend`)

```powershell
npm test          # website tests (a stand-in server, no backend needed)
npm run lint      # likely mistakes: unused or undefined names, Vue template errors
```

`npm run test:watch` reruns the tests as you edit. Run both before pushing: every push to `main` goes live on tree.deyan.uk.

---

## What to check

### Admin: Save / Discard (changes wait for Save)

1. Add a person (**＋ Add Person**). They appear in the middle of the screen, and **💾 Save** lights up with a count, e.g. `Save (1)`.
2. Right-click them to add a child, edit a name in the panel and press **Apply**, add a photo, and move a card. The count goes up.
3. In a private window, log in as an editor. None of these changes are visible yet.
4. Press **💾 Save**. The count disappears. Reload the editor's window: everything is there, including the photo.
5. Make another change and press **✕ Discard**. After you confirm, it's gone.
6. Make a change and close the tab. The browser warns you. Open the site again and log in: you're asked *"You have unsaved changes from … Restore them?"*
7. Try linking a third parent to someone. It's refused straight away.
8. **Logout** with unsaved changes asks for confirmation first.

### Admin: arranging cards

1. Click **🔒 Lock Position** (or press `A`) to unlock. The icon changes to 🔓.
2. Drag cards in any direction. Use `Ctrl+Z` / `Ctrl+Shift+Z` to undo and redo moves.
3. Shift-click several cards and drag them together. **Alt-drag** moves a whole branch.
4. Hold **Ctrl** while dragging to stop cards snapping into line.
5. Right-click a card and choose **Reset Branch** to put it back on the timeline.
6. While locked, dragging on a card pans the view instead.

### Editing people

1. Edit only someone's notes. Their gender, deceased status and dates stay unchanged.
2. Clear a field (e.g. untick "deceased"), save, then reload. It stays cleared.
3. Set a display name, then search for it.

### Users and roles (⚙ Admin Settings)

1. Add an **editor** and a **viewer**. Passwords must be at least 6 characters.
2. **Editor** (private window): can add and edit people, and their changes save immediately. They see no Save, Lock Position, Delete, unlink (×) or Import.
3. **Viewer:** can only look.
4. Change someone's role while they're logged in. It applies to their next action.

### Export / Import

Export, then import the same file. People, photos and card positions all come back.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `venv/bin/pip: No such file or directory` | Use the `~/.venvs/familytree` environment (step 1), or run `python -m ensurepip --upgrade` |
| Login says "Invalid credentials" | The local database has no users: run the `seed_admin.py` step |
| `ModuleNotFoundError: No module named 'jwt'` | The libraries changed (Dec 2026): `~/.venvs/familytree/bin/pip install -r requirements.txt` |
| Backend won't start: "SECRET_KEY is not set" | Add `SECRET_KEY=...` to `backend/.env` (any text locally) |
| "Too many failed login attempts" | Wait 15 minutes, or restart the backend (the count is kept in memory) |
| Logged out after updating | Expected once: logins from before the update stop working |
| You see your real data locally | You started the frontend with `npm run dev`. Use `npx vite --mode localtest` |
| `Cannot find native binding` when running Vite in WSL | Run the frontend from Windows PowerShell, not WSL |
| Backend won't start: error parsing `CORS_ORIGINS` | It must be a JSON list: `CORS_ORIGINS=["http://localhost:5173"]` |
| Red error bar after Save | Nothing was saved. The message says which change failed; fix it or press Discard |
