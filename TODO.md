# To do

## Due 26 Dec 2026: tidy up after the live update (Part C)

Only if the site has kept working since the update on 19 Dec 2026. Full details: [UPDATE-LIVE-SITE.md](UPDATE-LIVE-SITE.md) → "Part C — Tidy up".

On the Pi, as `deyan`:

```bash
sudo rm -rf /home/familytree/backend                       # the old copied folder
sudo rm /home/familytree/.cloudflared/config.yml           # unused: the tunnel runs from /etc/cloudflared/config.yml
```

- [ ] Remove the old backend folder
- [ ] Remove the unused tunnel config
- [ ] Check the first Sunday backup ran: `sudo ls -lh /mnt/ssd/family-tree/backups/` should list `family-tree-2026-12-20.zip`
- [ ] Keep `/mnt/ssd/family-tree/before-git-update-2026-12-19.tgz` until about March 2027
- [ ] In Cloudflare, **keep** the `familytree` Pages project: it is the live website

## Later

- [ ] Code health (review section 6): frontend tests and a linter, and one set of field names in the server and the website
- [ ] Your own ideas for the tree
