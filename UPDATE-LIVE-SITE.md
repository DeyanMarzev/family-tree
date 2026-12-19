# Updating the live site (one time, December 2026)

This brings tree.deyan.uk up to date with everything on GitHub:

- **Data safety:** import safety copies, full backup download (database + photos), weekly backups to the SSD (Sundays).
- **Security:** photos behind login, limits on failed logins, logging out that really ends the session.
- **Panel features:** change history with names, timeline, partner status and dates, coordinates with a map link, formatted notes.
- **Two people at once:** other people's changes appear within a few seconds without reloading, and a save can no longer silently overwrite someone else's change (you choose "keep mine" or "use theirs").
- **More to record:** approximate dates ("about 1940", "before 1900", year only), adoptive / step / foster parents, sources for facts, place of death and of marriage, and events (moves, burial, baptism, adoption, military service, education, work).

It also changes how updates arrive from now on:

| | Before | After |
|---|---|---|
| Website (Cloudflare Pages) | uploaded with `wrangler` | builds itself from GitHub on every push to `main` |
| Pi backend | files copied to `/home/familytree/backend` | a git clone in `/home/familytree/FamilyTree`, updated with `git pull` |

## ⚠️ First, today: change the admin password

The guide in this repo held the real admin password until 18 Dec 2026, and the repo is public. Treat that password as known to anyone:

1. On https://tree.deyan.uk: ⚙ Admin Settings → your user → **Edit** → **New Password** → a new, strong one → Save. If you used the old password anywhere else, change it there too.
2. While you're there, check the user list has no accounts you don't recognise.

A new password stops new logins, but anyone who already logged in with the old one stays logged in until the server's secret key changes. That happens in step B5 below, which logs everyone out once.

---

**Order matters: website first (Part A), then the Pi (Part B), in the same sitting.** The new website works with the old backend, but the old website can't show photos once the new backend is running.

**Between A and B, don't edit the tree.** With the old backend still running, events, parent types, sources and places of death/marriage don't save, the change history shows "not saved yet", and live updates are off. Everything else works, so viewing is fine.

Allow about an hour. Nothing in Part A or B deletes anything: the old Pages project and the old backend folder stay until Part C.

---

## Part A — Website: connect Cloudflare Pages to GitHub

Cloudflare can't switch an existing wrangler (Direct Upload) project to GitHub, so you make a new project and move the domain to it.

**A1. Create the project.** Cloudflare dashboard → **Workers & Pages** → **Create** → **Pages** tab → **Connect to Git**.
- Sign in to GitHub when asked and allow access to **only** the `DeyanMarzev/family-tree` repository.
- Project name: something new, e.g. `family-tree-web` (your old project keeps its name).
- Production branch: `main`.
- Framework preset: **None** (or Vite).
- Build command: `npm run build`
- Build output directory: `dist`
- **Root directory (advanced): `frontend`**
- Environment variables (advanced): `NODE_VERSION` = `22`
- **Save and Deploy.**

The API address (`https://api.deyan.uk/api`) comes from `frontend/.env` in the repo, so no other variables are needed.

**A2. Check the build.** It takes a minute or two. It must end with "Success". Opening the `….pages.dev` link should show the login screen. Logging in there won't work yet, because the backend only accepts requests from tree.deyan.uk. That's expected.

**A3. Move the domain.**
1. Old project → **Custom domains** → `tree.deyan.uk` → **Remove**.
2. New project → **Custom domains** → **Set up a custom domain** → `tree.deyan.uk` → **Activate**. Because the DNS is on Cloudflare, it updates the record itself.

The site may be unavailable for a few minutes in between.

**A4. Check.** Open https://tree.deyan.uk in a private window and log in. The tree and photos should look as before; the detail panel has new sections (birth, death, events). The backend is still the old one, so **Download full backup** won't work and new fields won't save until Part B. Go straight on to Part B.

From now on every push to `main` rebuilds the website. Other branches get a preview build at their own `….pages.dev` address, not on tree.deyan.uk.

---

## Part B — Pi: move the backend to git

Run these on the Pi as `deyan`. Copy one block at a time and check the output before going on.

**B1. Note where the data lives.**

```bash
sudo grep -E '^(DB_PATH|PHOTO_DIR)=' /home/familytree/backend/.env
```

The rest of this guide assumes `/data/family-tree/...` (the defaults). If yours differ, use your paths wherever `/data/family-tree` appears below.

**B2. Stop the backend and make a full safety copy on the SSD.**

```bash
sudo systemctl stop family-tree
sudo install -d -o familytree -g familytree -m 700 /mnt/ssd/family-tree /mnt/ssd/family-tree/backups
sudo tar czf /mnt/ssd/family-tree/before-git-update-$(date +%F).tgz -C / data/family-tree home/familytree/backend
sudo cp /etc/systemd/system/family-tree.service /mnt/ssd/family-tree/family-tree.service.old
sudo ls -lh /mnt/ssd/family-tree/
```

The `.tgz` has the database, the photos, and the whole old backend folder including its `.env`. The site is down from now until B6, usually 10–15 minutes.

**B3. Get the code from GitHub.**

```bash
sudo apt install -y git
sudo -u familytree git clone https://github.com/DeyanMarzev/family-tree.git /home/familytree/FamilyTree
```

**B4. Create its Python environment.** This takes a few minutes on the Pi.

```bash
cd /home/familytree/FamilyTree/backend
sudo -u familytree python3 -m venv venv
sudo -u familytree venv/bin/pip install -r requirements.txt
```

**B5. Bring over the settings, give the server a new secret key, and add the backup settings.**

```bash
ENVF=/home/familytree/FamilyTree/backend/.env
sudo -u familytree cp /home/familytree/backend/.env "$ENVF"
sudo chmod 600 "$ENVF"
# New secret key: logs everyone out once, so any login made with the old password ends
NEWKEY=$(python3 -c "import secrets; print(secrets.token_hex(32))")
sudo -u familytree sed -i "s/^SECRET_KEY=.*/SECRET_KEY=$NEWKEY/" "$ENVF"
unset NEWKEY
sudo -u familytree tee -a "$ENVF" > /dev/null <<'EOF'

# Weekly backups to the SSD
SCHEDULED_BACKUP_DIR=/mnt/ssd/family-tree/backups
SCHEDULED_BACKUP_REQUIRE_MOUNT=/mnt/ssd
EOF
sudo grep -c '^SECRET_KEY=' "$ENVF"     # should print 1
```

Everyone (you included) will need to log in again after B6. The backend now refuses to start without a proper `SECRET_KEY`, so if B6 fails, check this step first: `sudo grep -c '^SECRET_KEY=.\{32,\}' /home/familytree/FamilyTree/backend/.env` should print 1.

**B6. Point the service at the new folder and start it.**

```bash
sudo cp /home/familytree/FamilyTree/backend/family-tree.service /etc/systemd/system/family-tree.service
sudo systemctl daemon-reload
sudo systemctl start family-tree
sleep 3
systemctl is-active family-tree
curl -s http://localhost:8000/api/health; echo
```

This should print `active` and `{"status":"ok"}`.

On this first start the backend upgrades the database by itself: it adds the tables and columns for sessions, live updates, events, sources and parent types. Nothing existing is changed or removed, and B2's safety copy has the database as it was before.

The new service listens on `127.0.0.1` only (the tunnel reaches it there), instead of `0.0.0.0`. Other computers on your home network can no longer reach port 8000 directly. Local testing uses `npx vite --mode localtest` against your PC's own backend, so it isn't affected. If you do want LAN access back, change `--host 127.0.0.1` to `--host 0.0.0.0` in `/etc/systemd/system/family-tree.service`, then `sudo systemctl daemon-reload && sudo systemctl restart family-tree`.

**B7. Check the live site.** Open https://tree.deyan.uk and log in:
- The tree and photos show.
- ⚙ Admin Settings → **Download full backup** gives you a zip. Keep this one somewhere safe: it's your first full backup with photos.
- Right-click a photo → *Open image in new tab* works. Copy that address into a private window *without* the `?t=…` part: it should say "Log in to see photos".
- Open a person → **Events** → **Add event**, save one, and check it appears in **Change history** with your name. Delete it again if it was only a test.
- Live updates: open the site on your phone as well, change something on the PC (for example a place of birth) and save. The phone should show it within about 10 seconds without reloading.

**B8. Turn on the weekly backups** (Sundays at 03:30; this also runs one straight away).

```bash
sudo cp /home/familytree/FamilyTree/backend/family-tree-backup.service /etc/systemd/system/
sudo cp /home/familytree/FamilyTree/backend/family-tree-backup.timer   /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now family-tree-backup.timer
sudo systemctl start family-tree-backup
journalctl -u family-tree-backup -n 20 --no-pager
sudo ls -lh /mnt/ssd/family-tree/backups/
```

The log should say `Backup saved: /mnt/ssd/family-tree/backups/family-tree-….zip`. The Google Drive copy and the failure alerts are optional extras, described in `backend/InstructionForPi.md` → "Weekly backups to the SSD".

### If something goes wrong in Part B

Go back to exactly how it was:

```bash
sudo systemctl stop family-tree
sudo cp /mnt/ssd/family-tree/family-tree.service.old /etc/systemd/system/family-tree.service
sudo systemctl daemon-reload
sudo systemctl start family-tree
```

The old folder `/home/familytree/backend` was never changed, so the old version runs as before. The website from Part A works with it too (photos included, because the old backend serves them openly).

If the new backend started at least once, the database has its extra tables and columns. The old backend simply ignores them, so it keeps working, and anything recorded in the new fields stays in the database for when you try again. To get the database back exactly as it was before the update instead, restore it from B2's copy (this also undoes any edits made since):

```bash
sudo systemctl stop family-tree
# SQLite's side files belong to the newer database: remove them before restoring
sudo find /data/family-tree -maxdepth 1 \( -name '*.db-wal' -o -name '*.db-shm' \) -delete
sudo tar xzf /mnt/ssd/family-tree/before-git-update-*.tgz -C / data/family-tree
sudo systemctl start family-tree
```

Photos added since the update stay on disk but no longer appear in the tree.

---

## Part C — Tidy up (a week later, once all is well)

```bash
sudo rm -rf /home/familytree/backend                       # the old copied folder
sudo rm /home/familytree/.cloudflared/config.yml           # unused: the tunnel runs from /etc/cloudflared/config.yml
```

In Cloudflare, delete the old wrangler Pages project (Workers & Pages → old project → Settings → Delete).

Keep `/mnt/ssd/family-tree/before-git-update-….tgz` for a few months.

---

## Optional — Cloudflare Access

A second login gate in front of tree.deyan.uk (one-time codes by email, like home.deyan.uk). Steps: `backend/InstructionForPi.md` → "Optional: Cloudflare Access in front of the website".

---

## Updating later (every time)

**Website:** nothing to do. Pushing to `main` on GitHub rebuilds tree.deyan.uk. The website and the Pi can be a step apart for a while: the website copes with an older backend (new features just don't save yet). Still, update the Pi soon after a push that changes `backend/`.

A new version may upgrade the database the first time it starts (it does this itself). The weekly backup covers that, but before a big update it's worth taking ⚙ Admin Settings → **Download full backup** first.

**Pi:**

```bash
cd /home/familytree/FamilyTree
sudo -u familytree git pull
sudo -u familytree backend/venv/bin/pip install -r backend/requirements.txt   # only needed if requirements.txt changed
sudo systemctl restart family-tree
curl -s http://localhost:8000/api/health; echo
```
