# Relay: project guide

## 1. Architecture

```mermaid
flowchart LR
  B[Browser: React, Zustand, Tailwind] -- HTTPS REST --> P[Caddy TLS proxy]
  B <-- Socket.io --> P
  P --> A[Express + Socket.io]
  A --> D[(PostgreSQL)]
  A --> F[(Upload volume)]
  B <-- WebRTC audio, peer to peer --> B2[Other browsers]
```

| Decision | Why |
|---|---|
| Writes go through REST; sockets push events | One validated, authorized, rate-limited write path. Easy to test |
| PostgreSQL over MongoDB | Memberships, roles, reactions and replies are relational; constraints protect integrity |
| A DM is a channel of type `dm` | Replies, reactions, files and search work in DMs without duplicate code |
| Modular monolith, one container | Simple to run; API, UI and cookies share one origin |
| Plain parameterized SQL | No ORM layer to learn; the schema is the source of truth |

**Message flow:** `POST /channels/:id/messages` → token check → Zod validation → permission check → transaction
(message + attachments) → `message:new` to the channel room → notifications to user rooms.

**Rooms:** each socket joins `user:<id>` and one `channel:<id>` per readable channel. Membership or role changes
recompute rooms immediately, so a kicked user stops receiving events at once.

**Voice:** WebRTC mesh, capped at 8 per channel. The server only relays signalling between people in the same room.

## 2. Database schema

Full DDL with indexes and constraints: [`server/migrations/001_init.sql`](../server/migrations/001_init.sql).

```mermaid
erDiagram
  users ||--o{ refresh_tokens : has
  users ||--o{ server_members : joins
  servers ||--o{ server_members : contains
  servers ||--o{ roles : defines
  server_members ||--o{ member_roles : holds
  roles ||--o{ member_roles : assigned
  servers ||--o{ channels : has
  channels ||--o{ dm_members : "dm only"
  users ||--o{ dm_members : in
  channels ||--o{ messages : contains
  users ||--o{ messages : writes
  messages |o--o{ messages : replies
  messages ||--o{ reactions : receives
  messages ||--o{ attachments : carries
  messages ||--o{ notifications : triggers
```

To change the schema, add `002_name.sql`. Never edit an applied migration.

## 3. Frontend structure

```
client/src/
  main.tsx, App.tsx      bootstrap, session restore, layout
  index.css              theme tokens for dark and light
  types.ts               API shapes and permission bits
  store.ts               Zustand state and data loading
  lib/api.ts             fetch wrapper, silent token refresh
  lib/socket.ts          socket events → store
  lib/voice.ts           WebRTC peers
  components/
    AuthPage  Sidebar  Chat  MessageItem  Panels (members, search, inbox)  Modals  ui
```

Responsive: below `md` the navigation is a drawer; below `lg` the right-hand panel overlays the chat.

## 4. Backend structure

```
server/
  migrations/            SQL, applied on boot
  src/
    index.ts             startup, cleanup job, graceful shutdown
    app.ts               middleware, static files, error handler
    config.ts  db.ts     validated env, pool, transactions, migrator
    lib/                 route (validation + OpenAPI), tokens, permissions, serialize, errors
    modules/             auth, users, servers (roles, channels), messages (DMs, search, notifications), files
    realtime/            io, presence, voice
  test/api.test.ts       end-to-end tests on real PostgreSQL
  scripts/gen-docs.ts
```

As the app grows, split a module into `routes` / `service` / `repository` files.

## 5. API endpoints

See [API.md](API.md) and [openapi.json](openapi.json). Both are generated from the route declarations.

## 6. Authentication flow

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Server
  participant D as Database
  B->>S: POST /auth/login
  S->>D: verify bcrypt hash, store SHA-256 of new refresh token
  S-->>B: access JWT (15 min, kept in memory) + refresh cookie (30 days)
  B->>S: API calls with Bearer token; socket handshake with the same token
  B->>S: POST /auth/refresh (on 401, reload or socket expiry)
  S->>D: consume old token, issue a new one
  Note over S,D: a replayed old token revokes the whole session family
  B->>S: POST /auth/logout
  S->>D: revoke family, clear cookie
```

The refresh cookie is `HttpOnly`, `SameSite=Strict`, scoped to `/api/auth`, and `Secure` in production.

## Permissions

Bit field per role. Effective permissions = `@everyone` OR assigned roles; the owner and Administrator get all.
A user can only edit, assign or kick things ranked **below** their highest role, and only grant permissions they
already hold. Permissions are server-wide; there are no per-channel overrides yet.

## Security

- bcrypt (cost 12), constant-work login, rate limits on auth, messages and uploads
- Zod validation on every body and query; path ids checked; parameterized SQL only
- Every read and write re-checks access; search is restricted to readable channels before matching
- Helmet CSP; React escaping (no `innerHTML`); links limited to http(s)
- Uploads: size cap, random on-disk names, type detected from magic bytes, only raster images shown inline,
  signed expiring URLs
- Non-root container, secrets from environment, generic 500 responses

**Known limits:** an access token stays valid up to 15 minutes after logout; a signed file URL works for anyone
holding it for up to 48 hours; uploads are not virus-scanned; messages are not end-to-end encrypted.

## 7. Implementation plan

To build or review the project step by step. Each phase has a check before moving on.

| Phase | Work | Done when |
|---|---|---|
| 1 | Config, database, migration | Server boots, tables exist |
| 2 | Auth, profiles | Register, refresh, logout tests pass |
| 3 | Servers, invites, channels, permissions | Outsiders get 404, members see channels |
| 4 | Messages, sockets, presence | Two browsers chat live |
| 5 | Replies, edits, reactions, DMs, files | Related tests pass |
| 6 | Notifications, search, roles UI | Mentions arrive; escalation test passes |
| 7 | Voice, themes, mobile layout | Two-person call; 390px screen has no sideways scroll |
| 8 | Docker, TLS, backups | Deployed over HTTPS and a restore has been rehearsed |

Phases 1–7 are implemented here. Phase 8 is yours.

**Before a public launch:** email verification and password reset, account and message moderation tools
(ban, report), channel permission overrides, server-side unread state, CI, error monitoring.

**To scale beyond one instance:** Socket.io Redis adapter with sticky sessions, presence and voice state in Redis,
a shared rate-limit store, object storage (S3) for uploads, an SFU (LiveKit, mediasoup) for large voice rooms.

## 8. Deployment

On a Linux server with Docker, and a DNS record pointing to it (open ports 80 and 443):

```bash
git clone <your repo> relay && cd relay
cp .env.example .env
# set POSTGRES_PASSWORD, JWT_SECRET, DOMAIN, CLIENT_ORIGIN=https://<domain>, COOKIE_SECURE=true, TRUST_PROXY=1
docker compose --profile https up -d --build
curl https://<domain>/api/health
```

Caddy obtains and renews the TLS certificate. HTTPS is required for voice (microphone access).

- **Update:** `git pull && docker compose --profile https up -d --build`
- **Logs:** `docker compose logs -f app`
- **Backup database:** `docker compose exec -T db pg_dump -U relay relay | gzip > relay-$(date +%F).sql.gz`
- **Backup uploads:** `docker compose cp app:/data/uploads ./uploads-backup`
- **Voice across strict networks:** run a TURN server (for example coturn) and set `ICE_SERVERS`.
