# SafeAlert — Roadmap, Technical Risks and Open Decisions

**Status:** DRAFT v0.1 — awaiting approval. Covers brief item 16.

---

## 1. Development roadmap

Each chunk ends with: files created/modified, how to run, test cases, unfinished work, and **your approval before the next chunk starts**. "Done" means tested, not written.

| # | Chunk | Delivers | Depends on | Key acceptance checks |
|---|---|---|---|---|
| 0 | **SRS + architecture** *(this)* | These documents | — | You approve, answer §3 decisions |
| 1 | **Monorepo + backend foundation** | Workspaces, Express 5/TS, Zod env config, Mongo connection, pino logging, helmet/CORS/rate-limit, error envelope, validation helper, health/ready, test harness (Vitest + Supertest + in-memory Mongo), docker-compose (Mongo replica set, Redis) | 0 | `npm test` green; `/health/ready` returns 503 when DB is down; secrets absent from repo |
| 2 | **Auth, RBAC, audit** | User model, citizen register/login, OTP stub behind adapter, JWT + rotating refresh, bcrypt, MFA (TOTP) for staff, role/permission table in `packages/shared`, root-admin CLI, staff creation APIs, audit log (hash-chained) | 1 | Privilege-escalation test (role in register body ignored); refresh reuse revokes family; every permission-matrix cell tested |
| 3 | **Reports core** | Category config, report create/list-own, idempotency, state machines, timeline, pseudonymisation, privacy-safe projections, geo indexes | 2 | No endpoint exposes reporter identity to the wrong role; no area field on reports |
| 4 | **Media** | Cloudinary signature endpoint, asset verification/attach, failure paths | 3 | Foreign `publicId` rejected; upload outage doesn't block report |
| 5 | **Police core** | Stations + jurisdiction polygons, routing (`$geoIntersects`/`$geoNear`), case lifecycle, assignment with optimistic concurrency, escalation timers (queue) | 3, Redis | Double-assign race test; timer escalation test |
| 6 | **Government verification + hazard zones** | Verification queue API, hazard events, zone drafts, geometry validation, four-eyes approval, audience-preview counts | 3 | Self-approval rejected; invalid polygons rejected; report points never create geometry |
| 7 | **Real-time (Socket.IO)** | Namespaces/rooms, JWT handshake, event catalog, `seq` catch-up, Redis adapter | 5, 6 | Unauthorized room join impossible; token-expiry disconnect |
| 8 | **Alerts + FCM fan-out** | Alert model, audience computation, inside/outside payloads, queue workers, delivery tracking, update/all-clear/correction, receipts, device registration | 6, 7 | Inside vs. outside payload tests with fake FCM; idempotent fan-out; retry/prune logic |
| 9 | **Shared UI + Police dashboard** | React + Tailwind app, auth/MFA, dispatch queue, case detail, officer assignment, station/jurisdiction editor, audit viewer | 5, 7 | E2E (Playwright) dispatcher → officer flow |
| 10 | **Government dashboard** | Verification queue, zone editor (polygon draw), approval, alert composer, delivery dashboard, staff mgmt | 6, 8 | E2E report → verify → zone → approve → issue |
| 11 | **Citizen app I** | RN app shell, i18n (ne/en), auth, navigation, permissions onboarding | 2 | Runs on Android + iOS devices |
| 12 | **Citizen app II** | Report/SOS flow with maps, offline outbox, media upload, My Reports, location consent | 3, 4, 8 | Airplane-mode report sync test; SOS ≤ 2 taps |
| 13 | **Citizen app III** | Alerts inbox, critical vs. informational handling, channels, iOS critical/time-sensitive, Android channels, capability reporting | 8, 12 | **Real-device matrix** (silent, DND/Focus, battery saver, OEMs) |
| 14 | **Hardening and launch readiness** | Load/chaos tests, security review, backups/restore drill, observability, store submissions, runbooks, legal sign-offs | all | Pen-test findings closed; 100k-recipient fan-out test meets NFR-PERF-3 |

**Parallelisable after Chunk 3:** 4, 5, 6. **Long-lead items to start now (not code):** Apple Critical Alerts entitlement request (R2), SMS gateway account (D2), maps provider/key (D9), Google Play background-location declaration drafting, legal review of privacy obligations.

**Where the existing repo stands:** commit `366bcb4` already contains early root/backend scaffolding (package.json, tsconfig, eslint/prettier configs) I wrote before the SRS request arrived. It contains no application logic. Chunk 1 will either build on it or I'll remove it — your call (D11).

---

## 2. Technical risks

Likelihood / Impact: H/M/L.

| ID | Risk | L | I | Mitigation / contingency |
|---|---|---|---|---|
| **R1** | **Alert reaches nobody because of OS/OEM controls** (muted phone, DND, battery killers, notifications denied) | H | H | Capability tracking and honest coverage reporting; alarm-class Android channel; Time-Sensitive/Critical on iOS; in-app banner; SMS fallback; pursue cell-broadcast partnership; never advertise as a replacement for official systems. |
| **R2** | **Apple does not grant the Critical Alerts entitlement** (or takes long) | M | H | Apply immediately with a government letter of support if possible; ship with Time-Sensitive fallback; messaging reflects capability. |
| **R3** | Google Play / App Store review of background location, full-screen/alarm audio, emergency claims | M | M | Make background location optional; precise justification and demo videos; avoid prohibited use of alarm channels outside genuine emergencies; prepare appeals. |
| **R4** | **False/erroneous mass alert** (human error or compromised staff account) | L | H | Four-eyes approval, critical two-step confirm, audience preview, area/size limits, MFA, audit, corrections, rate limit on alert issuance, kill-switch for Government Admin to pause outbound alerts. |
| **R5** | **Stale or missing location** → wrong inside/outside classification | H | M | Freshness bands, D3 policy, on-device second check, preview coverage indicator, home-area informational fallback. |
| **R6** | Location data privacy breach / legal exposure | M | H | Minimisation, TTL, counts-only dashboards, encryption, legal review, DPIA-style assessment, access audit. |
| **R7** | Fan-out throughput/latency in a regional disaster | M | H | Queue prioritisation, batching, horizontally scaled workers, load tests to NFR-PERF-3, FCM quotas reviewed early, pre-computed audience counts. |
| **R8** | Poor connectivity in rural/mountain regions | H | M | Offline outbox, small payloads, retries, text-first reports, resumable media, SMS-based report alternative considered later. |
| **R9** | Maps provider cost/licensing/coverage in Nepal (tiles, geocoding quality, offline caching terms) | M | M | Decision D9; abstract provider behind an adapter; geocoding is optional enrichment; cache policy per licence. |
| **R10** | Reliance on added infra (Redis, queue) beyond the mandated stack | M | M | D1; managed Redis with persistence; sweeper jobs recover queued alert state; documented single-instance mode for development. |
| **R11** | Mongo geo query performance with huge zones or hundreds of thousands of users | M | M | Vertex/area caps, 2dsphere + compound filters on freshness, pagination in audience scans, load test; consider H3-cell pre-bucketing if needed. |
| **R12** | Abuse and spam reports overload dispatchers/verifiers | M | M | Phone verification, rate limits, trust signals, abuse queue, dedupe suggestions. |
| **R13** | Staff adoption/field usability (officers on poor devices; MFA friction) | M | M | Officer mobile-friendly web view/PWA or later native officer app (D6/D12); streamlined ack flow. |
| **R14** | Dependency churn (React Native, Expo vs. bare, TypeScript 7 / ESLint compat, Node 25 vs LTS) | M | L | Pin to LTS (Node 24, TS 6.0, Vitest 4); renovate cadence; CI matrix. |
| **R15** | Data-residency or government hosting requirements unknown | M | M | D10; keep deployment portable (containers, env config, no vendor-locked services except Cloudinary/FCM mandated). |
| **R16** | Zone drawing errors (wrong district, antimeridian/winding, huge polygons) | M | H | Server geometry validation, basemap + admin-boundary snapping, mandatory preview, approval review, size caps. |

---

## 3. Decisions needed from you

I will proceed with the **recommended** option if you reply "approved" without comment, except where noted as blocking.

| ID | Decision | Options | Recommendation |
|---|---|---|---|
| **D1** | Add **Redis** (Socket.IO adapter, queues, rate limits) to the mandated stack? | Yes / No (single-instance, in-process queue) | **Yes.** No-Redis cannot safely scale or recover queued alerts. *(Blocking for Chunks 5–8.)* |
| **D2** | Citizen identifier & SMS | Phone+OTP (needs SMS gateway) / Email+password only | **Phone-first with OTP**, behind an adapter; use a stub gateway until a provider is chosen. |
| **D3** | Stale-location policy for critical alerts | A) strict fresh-only (≤ 15 min) · B) include last-known-inside ≤ 60 min as inside (configurable per alert) | **B**, shown separately in preview. |
| **D4** | Anonymity & public incident display | A) reporters identified to authorities, never public; no public incident map · B) A plus verifier-authored public incident summaries at approximate location · C) allow anonymous-to-authorities reports | **A for launch**, B later; **no C** (abuse risk). |
| **D5** | Urgent zone amendment fast-path | Full four-eyes always / Admin-only fast path with reason + post-hoc review | **Full four-eyes always**, with a priority flag that pings approvers; revisit after drills. |
| **D6** | Officer MFA and who can create Police Admins | Officers: MFA required / optional; Police Admin creation: by Police Admin / by Gov Admin only | **Officers MFA optional (device-bound trusted sessions), required for Dispatcher/Admin; new Police Admins created only by Government Admin or CLI.** |
| **D7** | SMS fallback for critical-inside recipients | Include in v1 / defer | **Defer until D2 gateway exists;** design is ready. |
| **D8** | Dashboard token storage | HttpOnly cookie (needs CSRF protection) / in-memory + refresh rotation | **HttpOnly cookie, SameSite=Strict + CSRF token** for dashboards; secure storage for mobile. |
| **D9** | Maps / geocoding / routing provider | Google Maps Platform · Mapbox · OpenStreetMap-based (MapTiler/self-hosted OSM tiles + Nominatim/OSRM) | **Provider adapter + MapLibre/Leaflet on web; `react-native-maps` on mobile.** Pick the vendor after a Nepal coverage and pricing check; need a decision before Chunk 9. |
| **D10** | Hosting and data residency | Nepal-hosted / regional cloud / any | Unknown — need government/legal constraints before Chunk 14. |
| **D11** | The scaffold already in commit `366bcb4` | Keep and build on / remove for a clean start | **Keep** (config only); will adjust in Chunk 1. |
| **D12** | Police officer client | Officers use responsive web dashboard / separate officer mobile app later | **Responsive web (PWA) first**; native officer app only if field testing demands it. |
| **D13** | Language scope at launch | Nepali + English / add Maithili, Newari, etc. | **Nepali + English**; i18n structure allows more. |
| **D14** | Expo vs. bare React Native | Expo (dev client + config plugins) / bare | **Expo with development builds** (not Expo Go) — handles notifications, maps, permissions; native entitlements via config plugins. |
| **D15** | Mandated stack check: Node/TypeScript versions | Node 24 LTS + TS 6.0 + Vitest 4 / newest majors | **Node 24 LTS, TypeScript 6.0, Vitest 4** (TS 7 isn't supported by `typescript-eslint` yet; Vitest 5 doesn't list Node 25). |

---

## 4. What I need to hear from you

1. **Approve** the SRS/architecture, or list changes.
2. Reply to the decisions in §3 (or "accept recommendations").
3. Confirm the **role model** (six roles + CLI-bootstrapped root admin) and the **separation-of-duties rules** (SD-1…SD-4), especially that a Verifier can draft a zone but only a *different* Government Admin can approve and issue.

Nothing beyond these documents has been written, and I will not start Chunk 1 until you approve.
