# SafeAlert

Emergency reporting and response platform for Nepal. Citizens report incidents and disasters from a mobile app; police dispatch and resolve cases; government officials verify disaster reports, define danger zones on a map, and issue geographically targeted alerts.

> **Status: backend API (Chunks 1–2).** Authentication, role-based authorization, citizen reporting, government verification, police dispatch, officer availability, notifications and the API documentation are implemented and tested. **Not built yet:** hazard-zone drafting/approval endpoints, alert issuance, push delivery (FCM), media upload (Cloudinary), Socket.IO, MFA, and both web dashboards. The mobile app (`apps/mobile`) is in progress and is not covered here. See [What is not built yet](#what-is-not-built-yet).

## Applications

| App                  | Users                                    | Stack                                                   | Status                      |
| -------------------- | ---------------------------------------- | ------------------------------------------------------- | --------------------------- |
| Backend API          | all                                      | Node.js, Express 5, TypeScript, MongoDB + Mongoose, Zod | **Chunks 1–2 done**         |
| Citizen mobile app   | Citizens                                 | React Native (TypeScript), React Navigation             | in progress (`apps/mobile`) |
| Government dashboard | Government Admin, Government Verifier    | React + TypeScript, Tailwind CSS                        | built (`apps/gov-dashboard`) |
| Police dashboard     | Police Admin, Dispatcher, Police Officer | React + TypeScript, Tailwind CSS                        | built (`apps/police-dashboard`) |

Planned integrations: Firebase Cloud Messaging (push), Cloudinary (media), Socket.IO (real-time).

## The one geographic rule

A citizen's GPS position is **only the reported incident location** — a single point. It is never turned into an affected area. Danger zones exist only as polygons **drawn by an authorised government official and approved by a different official**. Emergency alerts are computed from approved zones only: people inside get high-priority alerts, everyone else gets ordinary informational notifications.

This is enforced in the code, not just by convention: report endpoints reject any `area`/`radius`/`polygon`/`geometry` field, reports have no area field in the database, verifying a report creates no zone and no alert (both tested), and critical notifications are rejected unless the recipient is inside an approved zone. Details: [docs/SRS.md §1.5](docs/SRS.md) and [docs/ARCHITECTURE.md §7](docs/ARCHITECTURE.md).

## Repository layout

```
apps/
  backend/                 Express + Mongoose API
    src/
      config/              environment parsing & validation (Zod)
      context.ts           app-wide dependencies (config, logger, bcrypt, JWT, OTP sender)
      db/                  MongoDB connection
      errors/              AppError hierarchy
      middleware/          authenticate, permissions, Zod validation, error handler, rate limits
      models/              model registry + index sync
      modules/             one folder per feature, each with
                           model / validation / dto / service / controller / routes:
                           auth, users, staff, reports, government, police, zones,
                           notifications, audit, health, common
      openapi/             route registry + OpenAPI 3.1 generator
      routes/              declares every endpoint
      scripts/             index sync, root-admin bootstrap CLI
      utils/               geo, pagination, phone, state machine, logger, validation
    tests/                 unit / model / http (Vitest + Supertest)
  mobile/                  citizen app (React Native / Expo) — in progress
docs/                      SRS, architecture, security, roadmap, database design
```

Every endpoint is declared **once** (`routes/index.ts` → each module's `*.routes.ts`). That single declaration mounts the Express route (rate limit → authentication → permission → Zod validation → handler) _and_ generates the OpenAPI document, so the documentation cannot drift from the behaviour.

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
#    set MONGODB_URI if your MongoDB is not at mongodb://127.0.0.1:27017
#    set JWT_ACCESS_SECRET to your own random value (required, >= 32 chars):
#       openssl rand -base64 48

# 3. start MongoDB (any way you like), e.g.
mongod --dbpath ./data/db

# 4. build indexes once (unique, partial, TTL, 2dsphere) — safe to re-run
npm run db:sync-indexes --workspace @safealert/backend

# 5. create the FIRST government administrator (the only way to bootstrap; there is no HTTP route)
npm run admin:create-root --workspace @safealert/backend -- \
  --email admin@gov.example.np --name "Full Name" \
  --authority "Authority name" --designation "Title"
#    -> prints a one-time temporary password; you must change it at first sign-in

# 6. run the API with auto-reload
npm run dev:backend
```

Then open **<http://localhost:4000/api/docs>** (Swagger UI) or fetch the spec at `/api/v1/openapi.json`.

```bash
curl http://localhost:4000/api/v1/health/ready
curl http://localhost:4000/api/v1/zones/active
```

Production build: `npm run build` then `npm run start --workspace @safealert/backend`.

### Provisioning the rest of the staff

Government and police accounts can **never** be created through public registration — `POST /auth/register` only ever creates a citizen and rejects unknown fields such as `role`. After the root admin exists:

1. Sign in: `POST /auth/staff/login`, change the temporary password (`POST /auth/password/change`).
2. `POST /stations` (Government Admin or Police Admin) to create police stations.
3. `POST /staff` creates accounts. The server decides whether _your_ role may grant the requested one: **Government Admin** → government admins, verifiers, police admins; **Police Admin** → dispatchers and officers at their own stations; nobody else. The response contains a one-time `temporaryPassword`; the new user must change it before the API lets them do anything else.

## Authentication in one page

| Topic             | Behaviour                                                                                                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign in           | Citizens: `POST /auth/login` (phone or e-mail). Staff: `POST /auth/staff/login` (e-mail). The two are not interchangeable.                                                                                                                              |
| Passwords         | bcrypt (cost ≥ 12 in production) over a SHA-256 pre-hash, so long passwords are not silently truncated. Citizens ≥ 8 characters, staff ≥ 12, common passwords refused.                                                                                  |
| Access token      | JWT, HS256 (algorithm pinned), 15 minutes. Send `Authorization: Bearer <token>`.                                                                                                                                                                        |
| Refresh token     | Opaque, stored only as a hash, **single use**: every refresh returns a new one. Presenting an old one revokes the whole session (theft detection).                                                                                                      |
| Logout            | `POST /auth/logout` / `logout-all` revoke sessions **immediately**: every request re-checks the session and the user's status/role in the database, so logout, password change, and disabling a staff account take effect at once, not at token expiry. |
| Failure behaviour | Unknown account, wrong password, wrong account type, locked or disabled account all return the **same** `AUTH_INVALID_CREDENTIALS`, and unknown accounts still cost a bcrypt comparison. 5 wrong passwords lock the account for 15 minutes.             |
| Password reset    | Citizens: `POST /auth/password/forgot` → 6-digit code (10 min, 5 attempts, single use, stored as HMAC) → `POST /auth/password/reset`. Always answers `202`. Staff passwords are reset by an administrator.                                              |
| Forced change     | Accounts created with a temporary password get `403 PASSWORD_CHANGE_REQUIRED` everywhere except `GET /me`, logout and password change.                                                                                                                  |

**Password-reset delivery.** No SMS/e-mail provider is chosen yet (decision D2). `OTP_DELIVERY=log` prints the code in the server log for local development; **production refuses that setting** and defaults to `disabled`, so password reset cannot deliver codes in production until a provider adapter is added (`modules/auth/otp.sender.ts`).

## Authorization

One table, `modules/auth/permissions.ts`, maps each role to the permissions it holds; routes declare the permission they need, and anything not listed is denied. Row-level rules sit in the services: citizens see only their own reports; dispatchers and police admins only the cases of their stations; officers only cases they are assigned to. A record outside your scope answers **404**, never 403, so its existence is not revealed.

| Role                | Can do (summary)                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Citizen             | report disasters and incidents, SOS, track own reports, notifications, devices                                                                    |
| Government Verifier | review and verify/reject disaster reports                                                                                                         |
| Government Admin    | everything a verifier does, plus reveal a reporter (audited), manage stations and government staff + police admins, read the government audit log |
| Police Admin        | dispatch queue, assignment, closing, manage dispatchers/officers of own stations, stations, police audit log                                      |
| Dispatcher          | triage, assign, reassign, close, notes, availability for own stations                                                                             |
| Police Officer      | own assignments: acknowledge, decline, progress, resolve, notes, duty status                                                                      |

## API overview

64 endpoints. The authoritative, always-current reference — with request/response examples and every error — is Swagger UI at `/api/docs`.

| Area                | Endpoints                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Auth                | `POST /auth/register · login · staff/login · refresh · logout · logout-all · password/forgot · password/reset · password/change`                       |
| Profile & devices   | `GET/PATCH /me` · `GET/PUT /me/devices` · `DELETE /me/devices/{installationId}`                                                                        |
| Disaster reports    | `POST /reports/disaster` · `GET /reports/disaster/mine` · `GET /reports/disaster/{id}` · `…/cancel` · `…/respond`                                      |
| Police reports, SOS | `POST /reports/police` · `POST /sos` · `GET /reports/police/mine` · `GET /reports/police/{id}`                                                         |
| Government          | `GET /gov/reports[/{id}]` · `POST …/start-review · verify · reject · request-info · duplicate · reveal-reporter`                                       |
| Police cases        | `GET /police/cases[/{id}]` · `POST …/triage · assign · reassign · reject · acknowledge · decline · status · resolve · close · notes · reveal-reporter` |
| Officers            | `GET /police/officers` · `PUT /police/me/duty` · `GET /police/me/assignments`                                                                          |
| Stations & staff    | `GET/POST /stations` · `GET/PATCH /stations/{id}` · `GET/POST /staff` · `PATCH /staff/{id}/status` · `POST /staff/{id}/reset-password`                 |
| Notifications       | `GET /notifications` · `GET …/unread-count` · `POST …/read-all` · `POST …/{id}/read`                                                                   |
| Audit               | `GET /audit-logs`                                                                                                                                      |
| Public              | `GET /zones/active[/{id}]` · `GET /health[/ready]` · `GET /openapi.json`                                                                               |

Conventions: every response is `{ "success": true, "data", "meta"? }` or `{ "success": false, "error": { "code", "message", "details"?, "requestId" } }` (switch on `code`); lists use cursor pagination (`limit`, `cursor`, `sortBy`, `order`, `withTotal`); creating a report accepts an `Idempotency-Key` header so a retry after a network failure returns the original instead of a duplicate.

## Configuration

All configuration comes from environment variables, validated at startup — the process refuses to start with a clear message if something is wrong. No credentials are committed or defaulted. See [`apps/backend/.env.example`](apps/backend/.env.example).

| Variable                                                    | Required | Default                  | Notes                                                                 |
| ----------------------------------------------------------- | -------- | ------------------------ | --------------------------------------------------------------------- |
| `MONGODB_URI`                                               | **yes**  | —                        | `mongodb://` or `mongodb+srv://`                                      |
| `JWT_ACCESS_SECRET`                                         | **yes**  | —                        | ≥ 32 characters; generate your own                                    |
| `NODE_ENV`                                                  | no       | `development`            | `production` also requires `CORS_ORIGINS` and `BCRYPT_COST ≥ 12`      |
| `PORT`                                                      | no       | `4000`                   |                                                                       |
| `LOG_LEVEL`                                                 | no       | `info`                   | pino levels                                                           |
| `CORS_ORIGINS`                                              | prod     | —                        | comma-separated dashboard origins (requests without `Origin` allowed) |
| `TRUST_PROXY`                                               | no       | `false`                  | number of reverse-proxy hops                                          |
| `BODY_LIMIT`                                                | no       | `100kb`                  |                                                                       |
| `RATE_LIMIT_WINDOW_MS` / `RATE_LIMIT_MAX`                   | no       | 15 min / 300             | global per-IP                                                         |
| `AUTH_RATE_LIMIT_MAX` / `REPORT_RATE_LIMIT_MAX`             | no       | 10 / 20                  | login/registration/reset; reports per user (SOS gets 3×)              |
| `JWT_ACCESS_TTL_SECONDS`                                    | no       | `900`                    |                                                                       |
| `REFRESH_TTL_CITIZEN_SECONDS` / `REFRESH_TTL_STAFF_SECONDS` | no       | 30 days / 12 hours       | sliding                                                               |
| `BCRYPT_COST`                                               | no       | `12`                     |                                                                       |
| `OTP_DELIVERY`                                              | no       | `log` (dev) / `disabled` | `log` is refused in production                                        |
| `DOCS_ENABLED`                                              | no       | on outside production    | Swagger UI and `openapi.json`                                         |
| `MONGODB_AUTO_INDEX`                                        | no       | on outside production    | in production run `db:sync-indexes`                                   |

## Scripts

Run from the repository root:

| Command                                                         | What it does                                                    |
| --------------------------------------------------------------- | --------------------------------------------------------------- |
| `npm run dev:backend`                                           | API with auto-reload (`tsx watch`, reads `apps/backend/.env`)   |
| `npm run build`                                                 | compile the workspaces                                          |
| `npm test --workspace @safealert/backend`                       | backend tests (throw-away MongoDB, see below)                   |
| `npm run db:sync-indexes --workspace @safealert/backend`        | create/update all indexes                                       |
| `npm run admin:create-root --workspace @safealert/backend -- …` | bootstrap the first government administrator                    |
| `npx eslint apps/backend` · `npx prettier --check apps/backend` | lint and format the backend (`docs/` is excluded from Prettier) |

## Testing

```bash
npm test --workspace @safealert/backend
```

Tests start a temporary MongoDB through `mongodb-memory-server`, using a `mongod` found on your `PATH` (or `MONGOMS_SYSTEM_BINARY`); without one it downloads a binary on first run. Each test file gets its own database with all indexes built, so unique/partial/TTL/2dsphere behaviour is tested against a real server, not mocks. In the HTTP tests, any error the server logs **fails the test**, so a failure cannot pass silently.

**370 tests in 23 files, all passing.** Highlights:

- **Generated from the route registry** (so new endpoints are covered automatically): every protected route rejects anonymous callers; for every route and every one of the six roles, access is granted or denied exactly as the permission table says; a pending forced-password-change blocks everything except the allowed few; the OpenAPI document validates, documents every route once, and every hand-written example response matches its declared schema.
- **Authentication:** token forgery (wrong secret, `alg: none`, wrong audience), expiry, refresh rotation and theft detection, logout/disable taking effect at once, lockout, password reset (single use, attempt cap, expiry), privilege-escalation attempts through registration and profile updates.
- **Domain flows:** SOS → dispatch → assign → acknowledge → en route → on scene → resolve → close, with the citizen's view checked at each step; verification workflow; duplicate and concurrent actions (two dispatchers assigning at once; two reviewers starting review at once; repeated close/reject).
- **Privacy:** a sweep seeds one citizen with distinctive data and checks that no endpoint reachable by staff or strangers returns the citizen's phone, e-mail, name or user id (with a detector check proving the scan can fail); request logs at `info` level contain no passwords, tokens, phone numbers or locations.

Beyond the automated tests, the compiled server was run against a real `mongod` and driven over HTTP through the whole chain (root-admin CLI → police admin → dispatcher and officer → citizen SOS taken to closed → disaster verification → token theft detection → Swagger UI): 43 checks, all passing.

## Continuous integration and GitHub Pages

- **CI** (`.github/workflows/ci.yml`) typechecks, tests and builds the backend and both dashboards on every push to `main` and every pull request. The tests start a throw-away MongoDB (downloaded by `mongodb-memory-server`, cached between runs).
- **Pages** (`.github/workflows/pages.yml`) publishes both dashboards on pushes to `main` that touch them: `https://<owner>.github.io/<repo>/gov/` and `/police/`, with a landing page at the root.

One-time setup:

1. **Settings → Pages → Build and deployment → Source: GitHub Actions.**
2. GitHub Pages serves static files only, so the backend must run on a public server. Then set:
   - the repository variable **`SAFEALERT_API_URL`** (Settings → Secrets and variables → Actions → Variables), for example `https://api.example.np/api/v1`. Until it is set, the dashboards show a notice that sign-in will not work;
   - `https://<owner>.github.io` in the backend's `CORS_ORIGINS`.
   - Optional variables: `SAFEALERT_MAP_TILE_URL` and `SAFEALERT_ROUTING_URL` (see each dashboard's `.env.example`).
3. **Session limitation on `github.io`.** The refresh cookie is `SameSite=Strict`, a deliberate CSRF defence. When the dashboards on `github.io` and the API live on different sites, browsers do not send that cookie, so staff must sign in again after a page reload or when the 15-minute access token expires. To fix this, give Pages a custom domain on the same site as the API (for example `police.safealert.example.np` with `api.safealert.example.np`). Do not relax the cookie.

## What is not built yet

Honest list of gaps (roadmap in [docs/ROADMAP_AND_RISKS.md](docs/ROADMAP_AND_RISKS.md)):

- **Hazard zones and alerts.** The `AffectedArea` model and public read endpoints exist, but there are no endpoints to draft, submit, approve or lift zones, no alert issuance, and no audience computation.
- **No push or real-time delivery.** Devices (FCM tokens) are registered and notifications are stored as in-app inbox entries, but nothing is sent through FCM or Socket.IO.
- **No media upload.** Reports accept Cloudinary metadata (only `https://res.cloudinary.com/…` URLs); there is no signed-upload endpoint yet.
- **No MFA.** The SRS requires TOTP for staff before production.
- **Phone numbers are not verified** at registration (no SMS provider), so a number can be registered by someone who does not own it; password reset still goes to the real owner.
- **Password-reset codes cannot be delivered in production** until an SMS/e-mail adapter is written.
- **Dashboard session storage:** refresh tokens are returned in the JSON body for all clients. HttpOnly-cookie + CSRF for the web dashboards (decision D8) is deferred until the dashboards exist.
- **Refresh races:** two truly simultaneous refreshes with the same token (e.g. a retry after a lost response) are treated as theft and end the session. A short grace window would fix this at the cost of weaker theft detection.
- **No multi-document transactions.** Multi-step actions (e.g. verify → timeline → notification → audit) are sequential; a crash between steps can leave a timeline entry or audit record missing. Needs a MongoDB replica set.
- **Audit log** is append-only but not hash-chained, and the insert-only database user that makes append-only real is a deployment task.
- **Escalation timers** (`ackDeadlineAt` is set, but nothing acts on it yet), forwarding a report to police, and citizen account suspension/deletion.
- **Rate limiting** uses an in-memory store (needs Redis before running more than one instance — decision D1).
- Government and police web dashboards.

## Documentation

| Doc                                                                  | Contents                                                                                                       |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| [docs/SRS.md](docs/SRS.md)                                           | scope, roles, permission matrix, functional & non-functional requirements, workflows                           |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)                         | components, data model, API, real-time, workflows, geographic alert design, Android/iOS emergency-alert limits |
| [docs/SECURITY_AND_RELIABILITY.md](docs/SECURITY_AND_RELIABILITY.md) | authentication design, privacy, error handling, failure scenarios, audit                                       |
| [docs/DATABASE.md](docs/DATABASE.md)                                 | implemented schemas, relationships, schema decisions, deviations from the architecture                         |
| [docs/ROADMAP_AND_RISKS.md](docs/ROADMAP_AND_RISKS.md)               | chunked roadmap, risks, open decisions                                                                         |

## Security notes

- Never commit `.env` files; `.gitignore` already excludes them. `JWT_ACCESS_SECRET` is yours to generate and must differ per environment.
- Mongoose runs with `sanitizeFilter` and `strictQuery`, blocking NoSQL operator injection. Server-built operators (`$in`, `$geoIntersects`, …) are explicitly marked `trusted()`; user input never is.
- Every request body and query schema is `.strict()`: unknown fields are a `400`, which blocks mass-assignment (`role`, `status`, …) and makes injection attempts visible.
- Request/response bodies are never logged, and sensitive paths are redacted; temporary passwords and contact details are served with `Cache-Control: no-store`.
- Emergency software must not be the only safety net: always show users how to reach official emergency numbers, and do not claim guaranteed delivery of alerts (see the Android/iOS limits in the architecture doc).
