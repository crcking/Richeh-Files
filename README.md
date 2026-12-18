# Richeh Files

Self-hosted personal cloud drive built with Docker, Node.js, and PostgreSQL — based on [Staaash](https://github.com/itsmeares/staaash) (`AGPL-3.0`).

Pre-built multi-architecture Docker images (`linux/amd64` and `linux/arm64`) are published automatically to GitHub Container Registry:

```text
ghcr.io/crcking/richeh-files:latest
```

## Features

In addition to Staaash's crash-safe journaled storage, previews, OCR search, upload links, and trash/restore, Richeh Files adds:

- **Password-locked folders:** Lock any individual folder with its own independent password.
- **Direct file sharing & uncompressed folder sharing:** Share files directly or share full folders without forcing a zip download.
- **Custom share link slugs:** Give any share link a readable custom URL (`/s/<custom-name>`) alongside standard links.
- **Customizable share branding:** Set a custom header logo and brand name from Admin Settings, plus an optional per-share header name, with redesigned animated share and upload pages.
- **Built-in WebDAV server (`/dav`):** Mount your drive on demand from macOS Finder, Windows, or mobile apps without keeping a full local copy.
  - Password-protected and locked folders are hidden from WebDAV.
  - All writes go through the durable storage mutation journal.
- **iPhone & Apple TV AirPlay compatibility:** Automatic MP4 compatibility detection (`moov` placement, H.264/HEVC tags, stereo AAC) with background conversion while leaving originals untouched, MKV support, pinch-to-zoom, fullscreen playback, and Screen Wake Lock.
- **Scheduled background media jobs:** Runs automatic media processing between `02:00` and `09:00` while keeping manual job runs available anytime.
- **Clean UI tweaks:** Favorites on Home, `Recent` removed across the workspace, confirmation prompt before moving items to Trash, and fast share creation on large libraries.

## Quick Start (Docker Compose — no `git clone` needed)

### Linux or macOS

```bash
mkdir richeh-files && cd richeh-files
curl -LO https://raw.githubusercontent.com/crcking/Richeh-Files/main/docker-compose.yml
curl -L https://raw.githubusercontent.com/crcking/Richeh-Files/main/example.env \
  | sed "s/^DB_PASSWORD=.*/DB_PASSWORD=$(openssl rand -hex 24)/" > .env
docker compose up -d
```

Open `http://localhost:2113` (or `http://<server-ip>:2113`) and create the owner account right away.

### Windows (PowerShell)

```powershell
mkdir richeh-files; cd richeh-files
curl.exe -LO https://raw.githubusercontent.com/crcking/Richeh-Files/main/docker-compose.yml
curl.exe -L -o .env https://raw.githubusercontent.com/crcking/Richeh-Files/main/example.env
notepad .env
```

Set `DB_PASSWORD` in `.env` to a long random alphanumeric string, save, then run:

```powershell
docker compose up -d
```

## Configuration

All settings live in `.env` (see [example.env](example.env)):

| Variable | Default | Description |
| --- | --- | --- |
| `UPLOAD_LOCATION` | `./library` | Host directory where your files are stored |
| `DB_DATA_LOCATION` | `./postgres` | Host directory for PostgreSQL data (back up together with files) |
| `DB_PASSWORD` | *(required)* | PostgreSQL password (letters and numbers recommended) |
| `STAAASH_PORT` | `2113` | Host port exposed by the web server |
| `STAAASH_PUBLIC_URL` | *(empty)* | Public URL (e.g. `https://drive.example.com`) for share links & HTTPS |
| `RICHEH_FILES_VERSION` | `latest` | Image tag on `ghcr.io/crcking/richeh-files` |
| `STAAASH_USER` | `root` | Optional `UID:GID` to own files inside `UPLOAD_LOCATION` |

## Updating

```bash
docker compose pull
docker compose up -d
```

## HTTPS with Caddy (Optional)

Download `compose.https.yml` and `Caddyfile` next to `docker-compose.yml`, set `STAAASH_PUBLIC_URL=https://drive.example.com` and `STAAASH_PORT=127.0.0.1:2113` in `.env`, uncomment:

```env
COMPOSE_PATH_SEPARATOR=,
COMPOSE_FILE=docker-compose.yml,compose.https.yml
```

Then run `docker compose up -d`.

## Connecting via WebDAV

Use your server address followed by `/dav`:

```text
https://drive.example.com/dav
```

Sign in with your Richeh Files email and password.

## Building Locally

If you prefer building from source:

```bash
git clone https://github.com/crcking/Richeh-Files.git
cd Richeh-Files
docker build -t ghcr.io/crcking/richeh-files:latest .
cp example.env .env
# Edit DB_PASSWORD in .env
docker compose up -d
```

## Backup Note

Richeh Files uses journaled storage mutations and recovery checks so crashes and restarts do not leave half-done moves or uploads, but it is a cloud drive — not a backup. Back up `UPLOAD_LOCATION` and `DB_DATA_LOCATION` together.

## Credits & License

Richeh Files is based on [Staaash](https://github.com/itsmeares/staaash) and licensed under the [GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE).
