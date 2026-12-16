# Relay

A Discord-inspired chat app: React + Tailwind, Node + Express, Socket.io, PostgreSQL, TypeScript throughout.

## Quick start (Docker)

    cp .env.example .env        # set POSTGRES_PASSWORD and JWT_SECRET (openssl rand -hex 32)
    docker compose up -d --build
    # open http://localhost:4000

## Local development (Node 22+, PostgreSQL 16+)

    createdb relay              # the DB role must be allowed to create the pg_trgm and citext extensions
    cp .env.example .env        # set JWT_SECRET and DATABASE_URL
    (cd server && npm ci && npm run dev)     # terminal 1, API on :4000, migrates on boot
    (cd client && npm ci && npm run dev)     # terminal 2, UI on :5173

## Tests

    createdb relay_test         # DISPOSABLE: the tests wipe it
    cd server && TEST_DATABASE_URL=postgres://USER:PASS@localhost:5432/relay_test npm test

## Docs

- [Architecture, structure, schema, auth, security, plan, deployment](docs/GUIDE.md)
- [API endpoints and socket events](docs/API.md) (`cd server && npm run docs` to regenerate)
