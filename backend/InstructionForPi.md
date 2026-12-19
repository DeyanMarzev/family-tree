# Deploying to the Raspberry Pi

> **Already running on the Pi?** To update it, see [UPDATE-LIVE-SITE.md](../UPDATE-LIVE-SITE.md) (moving to git, one time) and its "Updating later" section. This guide is for setting up from scratch.
>
> How it's laid out on the Pi: code in `/home/familytree/FamilyTree` (a git clone), data in `/data/family-tree`, weekly backups in `/mnt/ssd/family-tree/backups`, served at `https://api.deyan.uk` through the system `cloudflared` tunnel (`/etc/cloudflared/config.yml`). The website is on Cloudflare Pages, built from GitHub.

## Step 1 — Find the Pi's IP and connect

On your Windows machine, open a terminal and find the Pi:
```bash
ping raspberrypi.local
```
If that works, use `raspberrypi.local`. If not, log into your router and find the IP (something like `192.168.1.42`).

```bash
ssh pi@raspberrypi.local
# or
ssh pi@192.168.1.42
```
Default password is `raspberry` unless you changed it.

---

## Step 2 — Update the Pi and install dependencies

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y python3 python3-pip python3-venv git
```

Check Python version — needs 3.10+:
```bash
python3 --version
```
If it's older than 3.10, run:
```bash
sudo apt install -y python3.11 python3.11-venv
```

---

## Step 3 — Create a dedicated user (safer than running as `pi`)

```bash
sudo useradd -m -s /bin/bash familytree
sudo passwd familytree   # set a password
```

Switch to that user:
```bash
sudo su - familytree
```

---

## Step 4 — Get the code onto the Pi

```bash
# On the Pi, as the familytree user:
git clone https://github.com/DeyanMarzev/family-tree.git /home/familytree/FamilyTree
cd /home/familytree/FamilyTree/backend
```

Later updates are a `git pull` (see UPDATE-LIVE-SITE.md → "Updating later").

---

## Step 5 — Create the data directories

```bash
sudo mkdir -p /data/family-tree/photos
sudo chown -R familytree:familytree /data/family-tree
sudo chmod 750 /data/family-tree
```

---

## Step 6 — Set up the Python virtual environment

```bash
cd /home/familytree/FamilyTree/backend
python3 -m venv venv
venv/bin/pip install --upgrade pip
venv/bin/pip install -r requirements.txt
```

This will take a few minutes on the Pi — Pillow and bcrypt compile native extensions.

---

## Step 7 — Create the `.env` file

```bash
# Generate a secure secret key:
python3 -c "import secrets; print(secrets.token_hex(32))"
```

Copy that output, then:
```bash
nano .env
```

Paste this, filling in your values:
```
SECRET_KEY=<paste-the-key-you-generated-above>
DB_PATH=/data/family-tree/family.db
PHOTO_DIR=/data/family-tree/photos
CORS_ORIGINS=["http://localhost:5173","https://tree.deyan.uk"]
ACCESS_TOKEN_EXPIRE_MINUTES=1440
REFRESH_TOKEN_EXPIRE_DAYS=30
```

The server refuses to start without a `SECRET_KEY` (or with the example one), so this step can't be skipped.

Save with `Ctrl+O`, `Enter`, `Ctrl+X`. Then lock down the file:
```bash
chmod 600 .env
```

---

## Step 8 — Create the first admin user

```bash
venv/bin/python scripts/seed_admin.py \
  --username deyan \
  --password "<choose-a-strong-password>" \
  --display-name "Деян"
```

You should see: `Admin user 'deyan' created with id ...`

---

## Step 9 — Test it runs

```bash
venv/bin/uvicorn main:app --host 127.0.0.1 --port 8000
```

Open another terminal, SSH into the Pi, and test:
```bash
curl http://127.0.0.1:8000/api/health
# Should return: {"status":"ok"}
```

Press `Ctrl+C` to stop it.

---

## Step 10 — Install as a systemd service (runs on boot, auto-restarts)

Copy the service file:
```bash
sudo cp /home/familytree/FamilyTree/backend/family-tree.service /etc/systemd/system/
```

Open it and check the paths match your setup:
```bash
sudo nano /etc/systemd/system/family-tree.service
```

Make sure `WorkingDirectory` and `ExecStart` point to where your code actually lives. Then enable and start:

```bash
sudo systemctl daemon-reload
sudo systemctl enable family-tree
sudo systemctl start family-tree
```

Check it's running:
```bash
sudo systemctl status family-tree
# Should show: Active: active (running)
```

Check logs if something is wrong:
```bash
sudo journalctl -u family-tree -f
```

---

## Step 11 — Set up Cloudflare Tunnel

This exposes the Pi's port 8000 as `https://api.deyan.uk` without opening ports on your router. (The dashboard project runs its own, separate tunnel in Docker; this one also carries `temp.deyan.uk`.)

Install cloudflared:
```bash
curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64.deb -o cloudflared.deb
sudo dpkg -i cloudflared.deb
```

Authenticate (this opens a browser link — paste it on your Windows machine):
```bash
cloudflared tunnel login
```

Create the tunnel:
```bash
cloudflared tunnel create family-tree
```

Create the config file. When cloudflared runs as a system service it reads **`/etc/cloudflared/config.yml`** (a `~/.cloudflared/config.yml` is ignored):
```bash
sudo nano /etc/cloudflared/config.yml
```

```yaml
tunnel: <paste-the-tunnel-id-from-above>
credentials-file: /etc/cloudflared/<tunnel-id>.json

ingress:
  - hostname: api.deyan.uk
    service: http://localhost:8000
  - service: http_status:404
```

Copy the credentials file next to it (`sudo cp ~/.cloudflared/<tunnel-id>.json /etc/cloudflared/`), then route DNS (run once):
```bash
cloudflared tunnel route dns family-tree api.deyan.uk
```

The website itself (`tree.deyan.uk`) is served by Cloudflare Pages, not by the Pi. The backend's `CORS_ORIGINS` must include `https://tree.deyan.uk`.

Install cloudflared as a service:
```bash
sudo cloudflared service install
sudo systemctl start cloudflared
sudo systemctl enable cloudflared
```

---

## Verify everything works end-to-end

From your Windows machine (not the Pi):
```bash
curl https://api.deyan.uk/api/health
# {"status":"ok"}

curl -X POST https://api.deyan.uk/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"deyan","password":"your-strong-password"}'
# Returns {"access_token":"...","refresh_token":"...","photo_token":"..."}
```

The API docs are at `https://api.deyan.uk/api/docs` (Swagger UI).

---

## Quick reference — useful commands on the Pi

| Task | Command |
|------|---------|
| Check service status | `sudo systemctl status family-tree` |
| View live logs | `sudo journalctl -u family-tree -f` |
| Restart after code changes | `sudo systemctl restart family-tree` |
| Stop the service | `sudo systemctl stop family-tree` |
| DB location | `/data/family-tree/family.db` |
| Backup the DB (safe while running) | `sqlite3 /data/family-tree/family.db ".backup $HOME/backup-$(date +%Y%m%d).db"` (needs `sudo apt install sqlite3`) |
| Safety copies made before each import | `ls -lt /data/family-tree/backups/` |

> Don't back up with plain `cp` while the service runs: the database uses WAL mode, so recent changes may still be in `family.db-wal` and the copy can be incomplete.

---

## Undo an import

Every import first saves the current data to `/data/family-tree/backups/pre-import-<date>-<time>.db` (times are UTC). The newest 10 are kept. Photo files are never deleted by an import.

To go back to the data from before an import:

```bash
sudo systemctl stop family-tree
cd /data/family-tree
ls -lt backups/                                  # pick the copy to restore
sudo -u familytree mv family.db family.db.replaced   # keep the current data, just in case
sudo -u familytree rm -f family.db-wal family.db-shm
sudo -u familytree cp backups/pre-import-YYYYMMDD-HHMMSS.db family.db
sudo -u familytree chmod 600 family.db
sudo systemctl start family-tree
```

Once the tree looks right in the browser, you can delete `family.db.replaced`.

---

## Full backup and restore

**Make a backup:** in the app, open ⚙ Admin Settings → **Download full backup**. You get one zip with:

| In the zip | What it is |
|---|---|
| `family.db` | The whole database: people, links, users (with password hashes), layouts, history |
| `photos/` | Every photo and thumbnail |
| `family-tree.json` | The same data as the JSON export, readable without this app |
| `manifest.json` | When it was made, by whom, and how many people/photos it holds |

Keep it somewhere private — it contains your family's data.

**Restore it** (replaces the database and photos; the current ones are kept as `*.before-restore-<time>`, so this can be undone):

```bash
# Copy the zip to the Pi first, e.g. from Windows:
#   scp family-tree-backup-....zip familytree@raspberrypi.local:~
sudo systemctl stop family-tree
cd /home/familytree/family-tree/backend        # wherever the backend lives
sudo -u familytree venv/bin/python scripts/restore_backup.py ~/family-tree-backup-YYYYMMDD-HHMMSS.zip
sudo systemctl start family-tree
```

The script shows what is in the backup and asks you to type `yes` before changing anything. It reads `DB_PATH` and `PHOTO_DIR` from `.env`; use `--db-path` / `--photo-dir` to restore somewhere else.

The same script works on your PC to load a copy of the live tree for local testing (run it from `backend/` in WSL; it uses the local `.env`).

---

## Weekly backups to the SSD

Every Sunday at 03:30 (half an hour after the dashboard's backup) a systemd timer saves the same zip as **Download full backup** to the SSD:

- `/mnt/ssd/family-tree/backups/family-tree-YYYY-MM-DD.zip`
- the zips of the last **8 weeks** are kept; older ones are deleted (each is roughly the size of the database plus photos)
- if `/mnt/ssd` isn't mounted, the backup **fails and writes nothing**: the SSD is mounted with `nofail`, so without it `/mnt/ssd` is just an empty folder on the SD card
- if the Pi was off at that time, the missed backup runs soon after it starts
- to change the day or time, edit `OnCalendar=` in `family-tree-backup.timer` (e.g. `*-*-* 03:30:00` for every night), copy it to `/etc/systemd/system/` again and run `sudo systemctl daemon-reload`

### Set it up (once)

```bash
# 1. A folder on the SSD only the familytree user can open
sudo install -d -o familytree -g familytree -m 700 /mnt/ssd/family-tree /mnt/ssd/family-tree/backups

# 2. Add to the backend's .env (as the familytree user)
sudo -u familytree nano /home/familytree/FamilyTree/backend/.env
#    SCHEDULED_BACKUP_DIR=/mnt/ssd/family-tree/backups
#    SCHEDULED_BACKUP_REQUIRE_MOUNT=/mnt/ssd

# 3. Install the timer. The paths inside must match family-tree.service:
#    check with:  systemctl cat family-tree | grep -E 'WorkingDirectory|ExecStart'
sudo cp /home/familytree/FamilyTree/backend/family-tree-backup.service /etc/systemd/system/
sudo cp /home/familytree/FamilyTree/backend/family-tree-backup.timer   /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now family-tree-backup.timer

# 4. Run one now and check it
sudo systemctl start family-tree-backup
journalctl -u family-tree-backup -n 20 --no-pager
sudo ls -lh /mnt/ssd/family-tree/backups/
systemctl list-timers family-tree-backup.timer
```

A good run logs `Backup saved: /mnt/ssd/family-tree/backups/family-tree-….zip (…, N people, N photo files)`. Restore one exactly like a downloaded backup (see "Full backup and restore"):

```bash
sudo -u familytree venv/bin/python scripts/restore_backup.py /mnt/ssd/family-tree/backups/family-tree-YYYY-MM-DD.zip
```

### Optional: a copy in Google Drive

The dashboard already sends its backups to Google Drive with `rclone` (remote `gdrive`). rclone keeps its settings in the home folder of the user who set it up, which the `familytree` user can't read, so give it its own copy:

```bash
sudo install -d -o familytree -g familytree -m 700 /home/familytree/.config/rclone
sudo install -o familytree -g familytree -m 600 ~/.config/rclone/rclone.conf /home/familytree/.config/rclone/rclone.conf
sudo -u familytree rclone lsd gdrive:            # should list folders without errors
```

Then add `BACKUP_RCLONE_REMOTE=gdrive:family-tree-backups` to `.env` and run a backup now (step 4). Copies older than 30 days are deleted from Drive. The zips contain your family's data and the users' password hashes; to keep them unreadable to Google, wrap the remote in an rclone **crypt** remote (`rclone config` → `n` → storage `crypt` → remote `gdrive:family-tree-backups`) and use that remote's name instead. Write its password down somewhere safe: without it those copies can't be restored.

### Optional: be told when a backup fails

Create a check on healthchecks.io (period 7 days, grace 2 hours), and add its ping URL as `BACKUP_HEALTHCHECK_URL=https://hc-ping.com/…` in `.env`. Each backup pings it; a failure pings `…/fail` with the reason, and a week with no backup at all also alerts you.

---

## Optional: Cloudflare Access in front of the website

The app has its own login, failed-login limits and sessions. Cloudflare Access adds a second gate in front of `tree.deyan.uk`, so strangers don't even see the login page. Family members get a one-time code by email before the app's own login. You already use it for `home.deyan.uk`.

1. Cloudflare dashboard → **Zero Trust** → **Access** → **Applications** → **Add an application** → **Self-hosted**.
2. Application domain: `tree.deyan.uk`. Session duration: e.g. 1 month, so people aren't asked every day.
3. Policy: **Allow**, Include → **Emails** → the family's email addresses (one per person).
4. Login method: **One-time PIN** (no accounts needed).

Protect only `tree.deyan.uk`, not `api.deyan.uk`. The website calls the API from another address, and Access blocks those calls unless you also set up its CORS options; the API is already behind the app's login. To let someone in, add their email to the policy; to remove them, take it out (and delete or change their app user).

