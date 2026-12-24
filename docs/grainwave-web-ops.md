# Grainwave Web Operations Guide

This fork (`ccoggle-ui/silo-server`, branch `grainwave/main`) customizes Silo's embedded web client (`web/`) while leaving Silo's Go server untouched.

## Rules

1. **Pin both services together.** Never track `:latest` on Box D. `silo` runs the custom Grainwave image built from `grainwave/main`; `silo-transcode` runs the official `ghcr.io/silo-server/silo-server` image of the **same** Silo commit (tagged locally on Box D as `silo-server:official-<sha>`).
2. **Never downgrade across DB migrations.** Never deploy a fork built on an older Silo commit than the database was last migrated by.
3. **72-hour security lag rule.** If upstream Silo publishes a security fix and the fork cannot be merged, built, and verified within 72 hours, switch `silo` back to the official image of the fixed commit immediately. Live TV on the web disappears until the fork catches up; libraries, playback, plugins, and Android apps keep working.
4. **AGPL §13 compliance.** Push `grainwave/main` to `ccoggle-ui/silo-server` before deploying any change to Box D so remote users can fetch the corresponding source linked from the sign-in page and Account Settings.

## Updating to a New Upstream Silo Commit

1. **Check the nightly merge trial** (`.github/workflows/grainwave-nightly-merge.yml`) or merge locally in `C:\Projects\SiloServer-grainwave`:
   ```bash
   git fetch origin
   git merge --no-ff <target-silo-sha>
   ```
2. **Verify the web build:**
   ```bash
   pnpm --dir web install --frozen-lockfile
   pnpm --dir web format:check
   pnpm --dir web lint
   pnpm --dir web build
   pnpm --dir web budget:check
   ```
3. **Commit and push** `grainwave/main` to `fork` (`https://github.com/ccoggle-ui/silo-server.git`).
4. **Pull the matching official image** onto Box D and pin it locally before building the fork:
   ```bash
   ssh ccoggle@192.168.0.17 '
     docker pull ghcr.io/silo-server/silo-server:<tag-or-digest>
     docker tag ghcr.io/silo-server/silo-server:<tag-or-digest> silo-server:official-<short-sha>
   '
   ```

## Building the Custom Image (Windows -> Box B)

The official `ghcr.io/silo-server/silo-server` image is a **two-stage omnibus build**:
1. Root `Dockerfile` builds the base image (`grainwave-silo:<short-sha>-gw1-base`).
2. `omnibus/Dockerfile` layers s6-overlay, `PUID/PGID=911`, and the `/var/lib/silo -> /config/silo` symlink on top of the base image (`grainwave-silo:<short-sha>-gw1`). Deploying the base image alone fails startup against Box D's database (`artwork storage is recorded as "local|/config/silo/artwork"`).

Always stream `git -c core.autocrlf=false archive` to Box B (`remote-20`) for both stages. Building from a Windows working tree converts shell scripts (`scripts/configure-intel-qsv-runtime.sh`, `omnibus/rootfs/...`) to CRLF and breaks Linux builds/boot.

Read the official image's `BUILD_REVISION`, `BUILD_NUMBER`, and `BUILD_DATE` from `/api/v2/system/info` (or upstream commit/build metadata), then run:

```powershell
$rev = "<full-40-char-silo-sha>"
$short = $rev.Substring(0, 8)
$buildNum = "<official-build-number>"
$buildDate = "<iso-utc-date>"
$baseTag = "grainwave-silo:${short}-gw1-base"
$omniTag = "grainwave-silo:${short}-gw1"

git -C C:\Projects\SiloServer-grainwave -c core.autocrlf=false archive --format=tar HEAD |
  docker --context remote-20 build -t $baseTag `
    --build-arg BUILD_REVISION=$rev `
    --build-arg BUILD_DIRTY=false `
    --build-arg BUILD_NUMBER=$buildNum `
    --build-arg BUILD_DATE=$buildDate -

git -C C:\Projects\SiloServer-grainwave -c core.autocrlf=false archive --format=tar HEAD:omnibus |
  docker --context remote-20 build -t $omniTag `
    --build-arg SILO_IMAGE=$baseTag -
```

Stream the omnibus image from Box B to Box D:

```powershell
docker --context remote-20 save $omniTag | ssh ccoggle@192.168.0.17 docker load
```

## Deploying on Box D

**Check that nobody is watching first.** Recreating `silo` interrupts anyone who is watching. Both numbers must be 0:

```bash
ssh ccoggle@192.168.0.17 '
  echo "select count(*) from playback_sessions_sync where updated_at > now() - interval \$\$3 minutes\$\$" |
    docker exec -i silo-postgres-1 sh -c "psql -U \$POSTGRES_USER -d \$POSTGRES_DB -At"
  docker logs --since 2m grainwave-gateway 2>&1 | grep -Ec "/(hls|stream)/[^ ]*\.(ts|m3u8)"
'
```

For a web-only change, recreate only `silo` (`up -d --no-deps silo`) and leave `silo-transcode` running.

Always include **all three** compose files for `silo` (`docker-compose.yml`, `docker-compose.vaapi.yml`, `docker-compose.grainwave.yml`) so Intel QSV (`/dev/dri`) and the `grainwave-admin` network stay attached:

```bash
ssh ccoggle@192.168.0.17 '
  cd /opt/silo
  cp .env .env.bak-$(date +%Y%m%d%H%M)
  sed -i "s|^SILO_IMAGE=.*|SILO_IMAGE=grainwave-silo:<short-sha>-gw1|" .env
  sed -i "s|^SILO_TRANSCODE_IMAGE=.*|SILO_TRANSCODE_IMAGE=silo-server:official-<short-sha>|" .env
  docker compose -f docker-compose.yml -f docker-compose.vaapi.yml -f docker-compose.grainwave.yml up -d silo
  docker compose -f docker-compose.yml -f docker-compose.transcode.yml up -d silo-transcode
'
```

Verify:
- `curl -fsS http://192.168.0.17:8095/api/v2/system/info` (`server_version` matches `<short-sha>`)
- `curl -fsS http://192.168.0.17:8084/api/v1/health` (`status: "ok"`)
- `curl -fsS http://192.168.0.17:8097/System/Info/Public` (Jellyfin compat)
- `curl -fsS https://silo.beaconops.io/livetv/healthz` (Live TV gateway)

**Never run `silo version` or any other made-up `silo` subcommand in the live container.** An unknown subcommand starts a second Silo server against the live database. Use `/api/v2/system/info` for the version.

## Live Browser Tests

- **Full screen:** launch headed Chrome and Edge with `--disable-features=SuppressFullscreenFromUnfocusedView`. Otherwise full screen fails with `TypeError: not granted` whenever another window has focus. Playwright makes the page report that it has focus, so the cause doesn't show.
- **Cleanup:** use a temporary `qa-gw-*` user, then disable its gateway entry, delete the user, and confirm that no streams are left.

## Rollback to the Previous Fork Build

Each deploy saves the old settings as `.env.bak-<build>`, and older images stay on Box D. Set `SILO_IMAGE` to the previous `grainwave-silo:<short-sha>-gw<n>` tag and recreate `silo` as above. Do this before falling back to the official image, which has no Live TV on the web.

## Rollback to Official Silo Image

Swap `SILO_IMAGE` back to the pinned official image of the same commit and recreate `silo` (leave `silo-transcode` untouched):

```bash
ssh ccoggle@192.168.0.17 '
  cd /opt/silo
  sed -i "s|^SILO_IMAGE=.*|SILO_IMAGE=silo-server:official-<short-sha>|" .env
  docker compose -f docker-compose.yml -f docker-compose.vaapi.yml -f docker-compose.grainwave.yml up -d silo
'
```
