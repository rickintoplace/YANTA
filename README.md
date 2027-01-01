# YANTA

**A local-first workspace (notes, drawings, calendar and AI) that works fully offline and whose cloud can never read your data.**

Your notes are encrypted on your device before they sync anywhere. YANTA Cloud (or your own Google Drive) only ever stores ciphertext; the keys stay with you.

## Features

- **Markdown notes**: CodeMirror 6 editor with slash commands, autocomplete, inline image/video previews. Every note is a Yjs CRDT document: conflict-free, offline-first, collaboration-ready.
- **Drawings & slides**: Excalidraw drawings embedded in notes (`/drawing`), Mermaid import, slide decks with camera targets and presenter notes.
- **Calendar**: FullCalendar-based agenda with ICS sources, recurrence, and notes-events linking.
- **Sources (RSS)**: built-in reader for RSS/Atom feeds, podcasts and YouTube channels, with OPML import/export. Articles plug into everything else: save as note, append to the current note, star, or surface in the "New from your sources" dashboard widget.
- **AI assistant**: bring your own OpenRouter key, or use the AI quota included with YANTA Plus. Context building from notes, drawings and calendar.
- **Live sharing (Shared Spaces)**: share a note or a whole folder as a live space. Writers collaborate over WebRTC; readers get near-live updates through the cloud relay. Everything is end-to-end encrypted; the keys travel in the URL fragment, never to the server.
- **Public pages**: publish a note as a read-only page (`/share/<id>#k=…`). The payload is encrypted client-side; the decryption key stays in the link fragment.
- **Sync, three ways** (all client-side encrypted, see below):
  1. **YANTA Cloud**: zero-setup account sync ("it just works").
  2. **Your own Google Drive**: encrypted blobs in your Drive's hidden app data folder.
  3. **A local folder**: plain `.md` files next to a `.yanta/` CRDT directory; point Syncthing, Dropbox or iCloud at it.
- **Recovery Kit**: printable one-page document with the Recovery Key and a pairing QR code. Zero-knowledge means YANTA cannot reset your key; the kit is the guaranteed way back in.

## Security model

- All sync payloads are encrypted **on the client** with AES-256-GCM; keys are derived (HKDF) from a 256-bit Sync Key that never leaves your devices (`src/sync2/crypto.js`).
- Remote object names are HMAC-derived. The storage provider learns neither titles nor structure.
- Share links carry their keys in the URL **fragment** (`#…`), which browsers do not send to servers.
- The server enforces quotas and access roles, but can never decrypt content.

## Repository layout

| Path | What it is |
| --- | --- |
| `src/` | The web app (vanilla JS + Vite; React only where Excalidraw needs it) |
| `yanta-cloud-worker/` | Cloudflare Worker: accounts, encrypted object storage (D1/R2), public shares, shared spaces, billing webhooks, signaling relay (`/relay`) |
| `signaling/` | Standalone signaling server (legacy). The relay now runs as a Durable Object in the Worker; this stays as a self-hosting option |
| `sync-broker/` | Generic encrypted-object sync broker (self-hostable storage backend) |
| `yanta-agent-bridge/` | Local bridge for driving the app in automated tests |

## Deploying the Cloud Worker

```sh
cd yanta-cloud-worker && npm run deploy
```

The wrapper (`scripts/deploy-worker.sh`) handles three traps:

- **Auth.** Uses `CLOUDFLARE_API_TOKEN` if set, else `~/.config/yanta/cloudflare-token`,
  else the stored OAuth login. An API token (dashboard → My Profile → API Tokens →
  template *Edit Cloudflare Workers*) needs no browser and does not expire —
  the recommended setup: `set -Ux CLOUDFLARE_API_TOKEN <token>` (fish), or drop
  the token into that file.
- **The OAuth callback.** wrangler binds `[::1]:8976` only; browsers that resolve
  `localhost` to `127.0.0.1` fail with "unable to connect". The script bridges
  IPv4 → IPv6 for the login. By hand, replacing `localhost` with `[::1]` in the
  callback URL does the same.
- **Vars.** A deploy replaces *all* plain-text vars with what `wrangler.toml`
  declares — vars set only in the dashboard are wiped silently (this cost us the
  Paddle billing config, the VAPID public key and the RSS
  limits once). `scripts/check-worker-vars.mjs` diffs the live version against
  the config and aborts the deploy if anything would be dropped or changed.
  Run it alone with `npm run check:vars`. Secrets are a separate mechanism and
  survive deploys; set them with `wrangler secret put`.

Editing the Worker in the Cloudflare dashboard is not a supported path any more:
the code is split across modules and the signaling relay needs a Durable Object
migration, neither of which the dashboard editor can express.

## Development

```sh
npm install
npm run dev          # Vite dev server on 0.0.0.0

# In another terminal — the cloud backend:
cd yanta-cloud-worker
npm run db:migrate:local
npm run dev          # wrangler dev
```

Configuration is via Vite env vars (`VITE_YANTA_CLOUD_API_BASE_URL`, `VITE_GOOGLE_CLIENT_ID`, `VITE_PADDLE_*`, …). Without any of them the app still runs fully local-first.

```sh
npm run build        # production build to dist/
npm run preview
```

The File System Access API (folder sync) requires HTTPS or `localhost`.

## Deployment

The app is a static Vite build — any static host works (`vercel.json` included).

`/assets` must not be cached for long although the names are hashed: header rules
apply to a 404 as well, and while a release rolls out a new file can be missing
for a moment. Kept for a year, that 404 leaves the page without its stylesheet.
The service worker keeps the files that did load.

The backend is a Cloudflare Worker:

```sh
cd yanta-cloud-worker
npm run db:migrate:remote
npm run deploy
```

## Bring your own everything

YANTA is designed so the cloud is a convenience, not a dependency:

- **Storage**: local folder, Syncthing/Dropbox/iCloud, or your Google Drive.
- **AI**: your own OpenRouter API key.
- **Cloud**: the worker is in this repo — self-host it if you like (below).

## Self-hosting

You need a Cloudflare account (the backend is a Worker with D1, R2 and a
Durable Object) and a place for the static build.

1. **Worker.** In `yanta-cloud-worker/wrangler.toml` enter your own D1 database
   id and R2 bucket and set `APP_ORIGIN`, `PUBLIC_API_BASE_URL`,
   `BILLING_PUBLIC_ORIGIN`, `FROM_EMAIL` and `RELAY_ALLOWED_ORIGINS` to your
   addresses. Further app origins go into `ALLOWED_ORIGINS` (comma-separated).
   Drop the `USAGE` binding if Analytics Engine is not enabled for your account.
2. **Secrets** (`wrangler secret put`). `SESSION_SECRET` is required.
   `RESEND_API_KEY` sends the login codes; without it they only appear in the
   Worker log.
3. `npm run db:migrate:remote`, then `npx wrangler deploy`. (`npm run deploy`
   first compares the variables with those of an existing deployment.)
4. **App.** Point the `/cloud-api` rewrite in `vercel.json` to your Worker; on
   other hosts proxy `/cloud-api/*` there yourself (the login cookie needs app
   and API on one site). Build with
   `VITE_YANTA_SIGNALING_URL=wss://<your worker>/relay`.

### Sharing with people on other servers

Calendars, notes and folders can be shared between YANTA servers, yanta.page
included, and edited together live. Send the link of the share. The other person
pastes it into their own YANTA (*Calendar → Subscribe*, or anywhere on the
dashboard), or opens it and chooses *Open in my own YANTA* in the share dialog.

- The share stays on the server of whoever started it; the other side connects
  to it directly, after confirming. That server sees their IP address and
  encrypted data only.
- Both servers need https and a version that supports this.
- Invitations by e-mail address only reach accounts on the same server.

## License

YANTA is licensed under the **GNU Affero General Public License v3.0**, see [LICENSE](LICENSE). If you run a modified version as a network service, the AGPL requires you to offer its source to your users.
