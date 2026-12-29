# SafeAlert

Emergency reporting and response platform for Nepal. Citizens report incidents and disasters from a mobile app; police dispatch and resolve cases; government officials verify disaster reports, define danger zones on a map, and issue geographically targeted alerts.

> **Status: backend foundation only (Chunk 1).** The citizen app and the two web dashboards do not exist yet. Authentication, report/case APIs, media upload, push notifications, Socket.IO and alert issuance are **not implemented** — see [What works today](#what-works-today) and [What is not built yet](#what-is-not-built-yet).

## Three applications

| App                  | Users                                    | Stack                                                          | Status              |
| -------------------- | ---------------------------------------- | -------------------------------------------------------------- | ------------------- |
| Citizen mobile app   | Citizens                                 | React Native (TypeScript), React Navigation, React Native Maps | not started         |
| Government dashboard | Government Admin, Government Verifier    | React + TypeScript, Tailwind CSS                               | not started         |
| Police dashboard     | Police Admin, Dispatcher, Police Officer | React + TypeScript, Tailwind CSS                               | not started         |
| Backend API          | all of the above                         | Node.js, Express 5, TypeScript, MongoDB + Mongoose, Zod        | **foundation done** |

Planned integrations: JWT + bcrypt (auth), Firebase Cloud Messaging (push), Cloudinary (media), Socket.IO (real-time).

## The one geographic rule

A citizen's GPS position is **only the reported incident location** — a single point. It is never turned into an affected area. Danger zones exist only as polygons **drawn by an authorised government official and approved by a different official**. Emergency alerts are computed from approved zones only: people inside get high-priority alerts, everyone else gets ordinary informational notifications. The data model enforces this structurally (reports have no area field; critical notifications are rejected unless the recipient is inside an approved zone). Details: [docs/SRS.md §1.5](docs/SRS.md) and [docs/ARCHITECTURE.md §7](docs/ARCHITECTURE.md).

## Repository layout

```
apps/
  backend/                 Express + Mongoose API (the only app so far)
    src/
      config/              environment parsing & validation (Zod)
      db/                  MongoDB connection
      errors/              AppError hierarchy
      middleware/          request id, Zod validation, central error handler, rate limit
      models/              model registry + index sync
      modules/             feature modules: users, government, police, reports, zones,
                           notifications, audit, health, common
      routes/              /api/v1 router
      scripts/             operational scripts (index sync)
      utils/               geo, pagination, phone, state machine, logger
    tests/                 unit / model / http tests (Vitest)
docs/                      SRS, architecture, security, roadmap, database design
```

Each feature module keeps its **model, validation, service, controller and routes** in separate files.

## Requirements

- **Node.js 22.12+** (24 LTS recommended; `.nvmrc` says 24)
- **MongoDB** running locally or remote. Tested against MongoDB 8.3.
- npm 10+ (workspaces)

## Getting started

```bash
# 1. install all workspaces
npm install

# 2. configure the backend
cp apps/backend/.env.example apps/backend/.env
#    edit MONGODB_URI if your MongoDB is not at mongodb://127.0.0.1:27017

# 3. start MongoDB (any way you like), e.g.
mongod --dbpath ./data/db

# 4. build indexes once (unique, partial, 2dsphere) — safe to re-run
npm run db:sync-indexes --workspace @safealert/backend

# 5. run the API with auto-reload
npm run dev:backend
```

Check it is up:

```bash
curl http://localhost:4000/api/v1/health        # liveness
curl http://localhost:4000/api/v1/health/ready  # readiness (503 if MongoDB is unreachable)
curl http://localhost:4000/api/v1/zones/active  # public approved danger zones (empty at first)
```

Production build: `npm run build` then `npm run start --workspace @safealert/backend`.

## Configuration

All configuration comes from environment variables, validated at startup — the process refuses to start with a clear message if something is wrong. No credentials are committed or defaulted. See [`apps/backend/.env.example`](apps/backend/.env.example).

| Variable                                  | Required | Default                   | Notes                                                                                     |
| ----------------------------------------- | -------- | ------------------------- | ----------------------------------------------------------------------------------------- |
| `MONGODB_URI`                             | **yes**  | —                         | `mongodb://` or `mongodb+srv://`                                                          |
| `NODE_ENV`                                | no       | `development`             | `production` additionally requires `CORS_ORIGINS`                                         |
| `PORT`                                    | no       | `4000`                    |                                                                                           |
| `LOG_LEVEL`                               | no       | `info`                    | pino levels                                                                               |
| `CORS_ORIGINS`                            | prod     | —                         | comma-separated dashboard origins; requests without an `Origin` (mobile apps) are allowed |
| `TRUST_PROXY`                             | no       | `false`                   | number of reverse-proxy hops                                                              |
| `BODY_LIMIT`                              | no       | `100kb`                   |                                                                                           |
| `RATE_LIMIT_WINDOW_MS` / `RATE_LIMIT_MAX` | no       | 15 min / 300              | per-IP, in-memory store (single instance)                                                 |
| `MONGODB_AUTO_INDEX`                      | no       | `true` outside production | in production use `db:sync-indexes`                                                       |

## Scripts

Run from the repository root:

| Command                                                  | What it does                                                  |
| -------------------------------------------------------- | ------------------------------------------------------------- |
| `npm run dev:backend`                                    | API with auto-reload (`tsx watch`, reads `apps/backend/.env`) |
| `npm run build`                                          | compile all workspaces                                        |
| `npm test`                                               | all tests (starts a throw-away MongoDB; see below)            |
| `npm run typecheck`                                      | strict TypeScript check, including tests                      |
| `npm run lint`                                           | ESLint (type-aware)                                           |
| `npm run format` / `format:check`                        | Prettier (code; `docs/` is excluded)                          |
| `npm run db:sync-indexes --workspace @safealert/backend` | create/update all indexes                                     |

## Testing

```bash
npm test
```

Tests start a temporary MongoDB through `mongodb-memory-server`, using a `mongod` found on your `PATH` (or `MONGOMS_SYSTEM_BINARY`); without one it downloads a binary on first run. Each test file gets its own database with all indexes built, so unique/partial/2dsphere behaviour is tested against a real server, not mocks.

Current coverage — **126 tests, 13 files, all passing** — includes:

- config validation and fail-fast behaviour
- GeoJSON point/polygon validation, geodesic area, winding normalisation
- every model's validation rules, duplicate handling, state machines, optimistic concurrency, append-only guards
- 2dsphere index presence and an index-backed point-in-zone query
- keyset pagination across ties in both directions
- HTTP layer: error envelope, request ids, security headers, CORS allow-list, rate limiting, and the public zones endpoint (filtering, sorting, pagination, validation, privacy projection)

Beyond the automated tests, the compiled server was run against a real `mongod`: config fail-fast, index sync (all 13 collections), health/readiness through a database outage and recovery, and graceful shutdown on `SIGTERM`.

## What works today

**API** (`/api/v1`)

| Method & path           | Auth                    | Purpose                                                                                                                                                                                                           |
| ----------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`           | none                    | liveness                                                                                                                                                                                                          |
| `GET /health/ready`     | none                    | readiness; `503 NOT_READY` when the database is down                                                                                                                                                              |
| `GET /zones/active`     | none (public by design) | approved, currently valid danger zones. Query: `hazardType`, `severity`, `lng`+`lat` (zones containing a point), `sortBy` (`approvedAt`\|`validUntil`\|`areaKm2`), `order`, `limit` (≤100), `cursor`, `withTotal` |
| `GET /zones/active/:id` | none                    | one active zone (`404` for drafts/expired — indistinguishable from missing)                                                                                                                                       |

Every response uses one envelope: `{ "success": true, "data": …, "meta"?: … }` or `{ "success": false, "error": { "code", "message", "details"?, "requestId" } }`. Stack traces and driver messages never reach clients; duplicate-key errors name the field but never the value.

**Data layer** — 12 Mongoose models plus an atomic counter: `User`, `GovernmentAuthority`, `PoliceStation`, `PoliceOfficer`, `DisasterReport`, `PoliceCase`, `Assignment`, `CaseUpdate`, `AffectedArea`, `DeviceToken`, `Notification`, `AuditLog`. Relationships and every schema decision: [docs/DATABASE.md](docs/DATABASE.md).

## What is not built yet

Honest list of gaps (roadmap in [docs/ROADMAP_AND_RISKS.md](docs/ROADMAP_AND_RISKS.md)):

- **No authentication or authorization.** No login, JWT, bcrypt hashing, MFA, RBAC middleware, or root-admin CLI. The only open routes are health and the public zones read. Role _rules_ exist (`modules/users/roles.ts`) but nothing enforces them over HTTP yet.
- No report, case, assignment or zone-management endpoints (staff-side zone drafting/approval is model-level only).
- No Cloudinary, FCM, Socket.IO, SMS/OTP integration.
- No alert audience computation or delivery, and no user last-location model.
- Audit log is append-only but **not hash-chained**, and the "insert-only database user" that makes append-only real is a deployment task.
- Rate limiting uses an in-memory store (needs Redis before running more than one instance — see decision D1).
- Mobile app and both dashboards.

## Documentation

| Doc                                                                  | Contents                                                                                                       |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| [docs/SRS.md](docs/SRS.md)                                           | scope, roles, permission matrix, functional & non-functional requirements, workflows                           |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)                         | components, data model, API, real-time, workflows, geographic alert design, Android/iOS emergency-alert limits |
| [docs/SECURITY_AND_RELIABILITY.md](docs/SECURITY_AND_RELIABILITY.md) | authentication design, privacy, error handling, failure scenarios, audit                                       |
| [docs/DATABASE.md](docs/DATABASE.md)                                 | implemented schemas, relationships, schema decisions, deviations from the architecture                         |
| [docs/ROADMAP_AND_RISKS.md](docs/ROADMAP_AND_RISKS.md)               | chunked roadmap, risks, open decisions                                                                         |

## Security notes

- Never commit `.env` files; `.gitignore` already excludes them.
- Mongoose runs with `sanitizeFilter` and `strictQuery`, blocking NoSQL operator injection. Server-built geo operators are explicitly marked `trusted()`; user input never is.
- Privileged government/police accounts can never be created through public registration: the public path only produces `citizen`, `orgType` is derived server-side, and staff provisioning rules are centralised.
- Emergency software must not be the only safety net: always show users how to reach official emergency numbers, and do not claim guaranteed delivery of alerts (see the Android/iOS limits in the architecture doc).
