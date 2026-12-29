# SafeAlert — Security, Privacy and Reliability

**Status:** DRAFT v0.1 — awaiting approval. Covers brief items 14 (authentication and security) and 15 (error handling and failure scenarios).

Contents: 1 Authentication · 2 Authorization and API security · 3 Privacy and data protection · 4 Error handling model · 5 Failure scenarios · 6 Audit logging · 7 Threats and mitigations

---

## 1. Authentication architecture

### 1.1 Account creation rules (the privileged-account guarantee)

| Account type | How it is created | Enforcement |
|---|---|---|
| Citizen | Public `POST /auth/register` | Server **hard-codes** `role=citizen`, `orgType=citizen`. The request schema has no `role` field and Zod strips unknown keys; a test posts `role: "government_admin"` and asserts it is ignored. |
| Root Government Admin | **CLI only** (`npm run admin:create-root`) on a host with DB access | No HTTP route exists. Command refuses if a root admin already exists unless `--force` with an operator confirmation. |
| Government staff | `POST /gov/staff` by a Government Admin | Admin cannot grant above own role; `orgType=government` set by server. |
| Police staff | `POST /police/staff` by a Police Admin | Police Admin cannot create government accounts; Police Admin cannot create other Police Admins unless policy **[DECISION D6]** allows. |

New staff receive a one-time invitation (or temporary password); first login forces password change and TOTP enrolment.

### 1.2 Token model

```mermaid
sequenceDiagram
    autonumber
    participant App
    participant API
    participant DB
    App->>API: POST /auth/login (credentials)
    API->>DB: verify bcrypt hash, check status, lockout
    API->>DB: create Session{familyId, refreshTokenHash}
    API-->>App: accessJWT (15 min) + refresh token (opaque, 30 d citizen / 12 h staff)
    App->>API: request with Authorization: Bearer accessJWT
    App->>API: POST /auth/refresh (refresh token)
    API->>DB: lookup hash, rotate → new refresh, mark old replacedBy
    alt old token presented again (reuse)
        API->>DB: revoke entire familyId
        API-->>App: 401 AUTH_SESSION_REVOKED → force login
    end
```

| Item | Decision |
|---|---|
| Access token | JWT (HS256 with a ≥ 256-bit secret **from env**, or RS256/EdDSA if keys are managed); 15 min lifetime; claims `sub`, `role`, `org`, `aud` (`citizen-app`/`gov-dashboard`/`police-dashboard`), `jti`, `iat`, `exp`. Algorithm pinned on verification (no `alg: none`). |
| Refresh token | Random 256-bit opaque string, **stored hashed** (SHA-256) server-side, rotated on every use, reuse detection revokes the family. Citizen app: OS keychain/keystore (Keychain / EncryptedSharedPreferences). Dashboards: `HttpOnly; Secure; SameSite=Strict` cookie **or** in-memory + rotation **[DECISION D8]**. |
| Password | bcrypt, cost ≥ 12 (tuned so a hash takes ~250 ms on prod hardware); 72-byte bcrypt limit handled by pre-hashing (SHA-256 → base64) or length cap documented; minimum length 10 for staff, 8 for citizens plus breached-password check; never logged. |
| Login protection | Generic error for unknown user / wrong password; constant-ish timing (dummy hash compare); per-account and per-IP throttling; temporary lockout with exponential backoff; staff lockout alerts Admin. |
| MFA | TOTP (RFC 6238) **mandatory** for Government Admin/Verifier, Police Admin, Dispatcher; recovery codes; secret encrypted at rest. Officers: see D6. |
| Citizen verification | OTP to phone (and/or email) before the first report is accepted; OTP rate-limited, short-lived, single-use, hashed. |
| Logout | Revokes the session family; logout-all revokes every family. Disabling a staff user revokes all sessions and disconnects sockets within seconds. |
| Sockets | Same access JWT in handshake; server re-checks expiry and session revocation (§ARCHITECTURE 5.1). |

---

## 2. Authorization and API security

1. **RBAC:** `packages/shared` holds a single `role → permission[]` table. Routes declare `requirePermission('zone:approve')`. Unknown or missing permission → deny (default-deny).
2. **Row-level scope** in services, not controllers: citizens → `reporterId = sub`; dispatcher → `stationId ∈ user.stationIds`; officer → `assignment.officerId = sub`; government → disaster `kind` only; police → police `kind` only. A scoped repository wrapper makes forgetting the scope a type error.
3. **State-machine guards:** transitions check current state and actor permission; `approvedBy ≠ draftedBy` enforced in the service and a Mongoose validator; alert issue requires an `approved`, unexpired zone.
4. **Input validation:** Zod on `params`, `query`, `body`; strict objects; length caps (descriptions, arrays); GeoJSON schema (type, coordinate ranges, ring closure, vertex cap); `mongoose.set('sanitizeFilter', true)` and no raw user objects in queries (`$where`, operator injection).
5. **Transport & headers:** TLS only (HSTS), `helmet`, CORS allowlist for dashboards (mobile requests have no Origin), body-size limits, request timeouts, `trust proxy` configured explicitly.
6. **Rate limiting:** global; tight on `/auth/*`, OTP, `POST /reports`, `/sos`, `reveal-reporter`; Redis-backed so it holds across instances.
7. **Media safety:** Cloudinary uploads use **signed parameters scoped to** user, folder, allowed formats, max bytes/duration, short expiry. The server re-validates the asset on attach (type, size, ownership, folder), rejects foreign `publicId`s, and never proxies arbitrary URLs (SSRF). Reporter media URLs are delivered only to authorized staff; public views do not show raw citizen media unless a verifier explicitly publishes a sanitized item **[DECISION D4]**.
8. **Secrets:** all via environment/secret manager; `.env.example` has names only; startup fails fast on missing/weak secrets (Zod-validated config); no secrets in logs, client bundles, or git.
9. **Dependencies & CI:** lockfile, `npm audit`/Dependabot, pinned Node LTS, secret scanning, lint + typecheck + tests required to merge.
10. **Dashboards:** no tokens in `localStorage` if cookies are chosen (D8); strict CSP; React escapes output; user text never rendered as HTML; map popups sanitised.
11. **Mobile:** certificate pinning considered (trade-off: rotation risk) — default off, revisit in Chunk 14; jailbreak/root detection not enforced (low value, false positives); secure storage for tokens; no sensitive data in logs/screenshots of SOS screens where OS allows.

---

## 3. Privacy and data protection

### 3.1 Data classification

| Class | Examples | Handling |
|---|---|---|
| **Restricted PII** | phone, email, exact reporter location + identity link, media of people, SOS location trails | Encrypted at rest (managed disk/DB encryption), field-level encryption for phone/email where feasible, access logged, never in list payloads or logs. |
| **Operational** | report text, status, case notes | Role-scoped; retained per schedule. |
| **Public** | approved zone outlines, issued alert text, categories | May be served unauthenticated (rate-limited), contain no personal data. |

### 3.2 Rules

- **Reporter pseudonym:** Government verifiers and police list views show `reporterPseudonym` (stable per user, not reversible without DB access). Real contact details are available only via an **audited reveal action** with a stated reason (Gov Admin; case-assigned police roles).
- **No public exposure:** public endpoints never return reporter identity, exact report coordinates, free-text from reports, or raw citizen media. A "public incident" is a *separately authored* verifier summary at approximate (rounded) location, if enabled at all **[DECISION D4]**.
- **Location minimisation:** one last-known point per consenting user, TTL-expired; SOS trails stored only for the case and retained under the police retention rule; officer location only while on duty.
- **Audience privacy:** dashboards show **counts**, never "who is in the zone".
- **Logging:** pino with redaction (`authorization`, `password`, `token`, `phone`, `email`, `location`); request logs record IDs, not bodies.
- **Retention (proposed, to confirm with counsel):** user location 24–72 h; report records 3–7 years; media aligned with report; audit logs ≥ 7 years; OTPs minutes; refresh sessions until expiry.
- **User rights:** export own data, delete account (PII removed; reports pseudonymised, kept where legally required for public-safety records).
- **Children / minors, third-party reporting, bystander images:** policy to be written with legal review before launch.

---

## 4. Error handling model

### 4.1 Backend

| Concern | Design |
|---|---|
| Error classes | `AppError(code, httpStatus, message, details?)` with subclasses (`ValidationError`, `AuthError`, `ForbiddenError`, `NotFoundError`, `ConflictError`, `RateLimitError`, `UpstreamError`). Unknown errors → `500 INTERNAL_ERROR` with a generic message. |
| Central handler | Maps Zod, Mongoose (validation, duplicate key `E11000` → `409`, cast errors → `400`), JWT, body-parser (`413`, malformed JSON `400`) and `AppError` to the standard envelope. Express 5 forwards async rejections automatically. |
| Request ID | Generated (or accepted from trusted proxy) per request; returned in every error and logged. |
| Logging | `5xx` logged with stack at `error`; `4xx` at `info/warn` without stack; security events (auth failures, forbidden, reveal-reporter) at `warn` plus audit when sensitive. |
| Process-level | `unhandledRejection`/`uncaughtException` → log + graceful shutdown (stop accepting, drain, close DB) and process manager restarts. |
| Dependencies | Timeouts and retry-with-backoff on FCM/Cloudinary/SMS; circuit breaker around providers; failures never block unrelated requests. |
| Health | `/health` (liveness); `/health/ready` checks Mongo and Redis (and queue depth threshold) → `503` if not ready so the load balancer drains it. |

### 4.2 Clients

| Concern | Design |
|---|---|
| States | Every screen implements **loading, empty, error, offline** states (explicit requirement). |
| Network | Request wrapper with timeout, retry with jitter for idempotent calls, token refresh on `401` (single-flight), global offline banner. |
| Mobile queue | Persistent outbox for reports/SOS/media; visible "waiting to send" state; never silently discards. |
| Error UX | Error `code` → localised message; `requestId` shown on a "Report a problem" detail; no raw server text. |
| Dashboards | Optimistic UI only for safe actions; state-changing actions (assign, approve, issue) wait for confirmation and show conflict errors clearly ("Already assigned by another dispatcher"). |
| Version | `426`/`UPGRADE_REQUIRED` → blocking update screen with store link. |

---

## 5. Failure scenarios

| # | Scenario | Detection | System behaviour | User / operator experience |
|---|---|---|---|---|
| F1 | **No connectivity at report time** | Request timeout / `NetInfo` | Report + media stored in outbox with idempotency key; retried with backoff on reconnect; SOS also shows the dial-emergency-number button. | "Saved — will send when you're online." Status chip `waiting`. |
| F2 | **GPS unavailable / inaccurate** | Permission denied, `accuracy > threshold`, timeout | App offers manual pin; stores `locationSource` + `accuracyMeters`; if none at all, report still allowed with a text address (flagged `locationUnverified`). SOS without any fix sends with last-known position + age. | Dispatcher/verifier sees an accuracy ring and a warning icon. |
| F3 | **Duplicate submit** (double tap, retry after timeout) | Unique `(reporterId, idempotencyKey)` | Server returns the original `201` body. | One report only. |
| F4 | **Duplicate reports of one incident** | Same category/nearby/time heuristic | Suggestion only (never auto-merge, never creates an area — GR-2); verifier/dispatcher merges manually. | "Possible duplicate" badge. |
| F5 | **Cloudinary down / upload fails** | Upload error, asset validation fails | Report text submits without media (`media.status=pending`); client retries upload and attaches later; server rejects unvalidated assets. | "Photo still uploading" on the report; staff see "media pending". |
| F6 | **Oversized/disallowed file** | Client precheck + signature constraints + server validation | Rejected with `MEDIA_REJECTED`; text report unaffected. | Clear message. |
| F7 | **MongoDB primary failover** | Driver errors, `/ready` 503 | Driver retryable writes; API returns `503` + `Retry-After` during election; clients retry; no partial state (multi-document operations use transactions on the replica set). | Brief "try again" for new writes. |
| F8 | **Redis unavailable** | Connection errors | Rate limiting falls back to in-process (degraded); Socket.IO falls back to single-node semantics; **queues pause** — alert issue returns `503` rather than accepting an alert it cannot enqueue (alert state is saved as `issue_pending` and recovered by a sweeper when Redis returns). | Staff see "Alert queued — delivery delayed" banner. |
| F9 | **FCM outage / partial failure** | HTTP 5xx / per-token errors | Per-message retry with backoff; `UNREGISTERED`/`INVALID_ARGUMENT` tokens removed; failures remain on the delivery dashboard; Socket.IO + in-app active-alert banner + optional SMS for critical-inside still operate. | Admin sees failure counts and can **resend to failed**. |
| F10 | **Push delivered but muted/blocked by user or OS** | Device permission snapshot; no receipt | Cannot be solved by software (§ARCHITECTURE 7.9); preview shows "N devices cannot receive critical alerts"; SMS fallback where enabled. | Honest coverage statement to officials and to the user in-app. |
| F11 | **Socket disconnect** | Heartbeat / `disconnect` | Auto-reconnect with backoff; on reconnect client requests `?since=seq` catch-up; push continues to work meanwhile. | Small "reconnecting…" indicator in dashboards. |
| F12 | **Stale/unknown user location at alert time** | `capturedAt` older than `T_fresh` | Classified per D3 policy; surfaced in the preview counts. | Approver decides with accurate numbers. |
| F13 | **Invalid zone polygon** | Geometry validator | `422 VALIDATION_FAILED` with specific reasons (self-intersection, area too large, outside Nepal). | Editor highlights the problem. |
| F14 | **Approver also drafter** | Service + validator | `403 SEPARATION_OF_DUTIES`. | Clear message. |
| F15 | **Alert issued in error** | Human | Immediate **correction** alert, lift zone, audit trail; mandatory reason. | Recipients get a clearly linked correction. |
| F16 | **Two dispatchers assign simultaneously** | Case `version` conditional update | Loser gets `409 CONFLICT_STATE` with the winner shown. | "Already assigned to Officer X." |
| F17 | **Officer doesn't acknowledge** | Ack timer | Re-notify → notify dispatcher → suggest reassignment → escalate to Police Admin. | Case highlighted red in queue. |
| F18 | **Dispatcher absent during SOS** | SOS ack timer (60 s) | Escalate to all on-duty dispatchers, then Police Admin, then neighbouring station. | Sound + banner. |
| F19 | **Token expiry mid-action** | `401 TOKEN_EXPIRED` | Single-flight refresh and replay; if refresh fails, preserve form state and prompt re-login. | No lost drafts. |
| F20 | **Refresh token reuse (theft)** | Reuse detection | Revoke family; audit event; force re-login on all that family's devices. | "Signed out for security." |
| F21 | **Clock skew on devices** | Server time vs. client time | Server timestamps are authoritative; client time stored only as `capturedAtClient`. | — |
| F22 | **Abuse: spam/false reports** | Rate limit, trust score, repeated rejections | Throttle, shadow-flag, suspend by admin with audit; SOS never auto-blocked, but flagged for dispatcher review. | Admins see abuse queue. |
| F23 | **Large burst (disaster spike)** | Queue depth metrics | Autoscale workers; prioritise queues (`alerts` > `sos` > `reports` > `analytics`); cursor pagination keeps dashboards responsive. | Degrade analytics first, never alerts. |
| F24 | **Mapping provider outage / quota** | Tile/geocode errors | Map shows raw coordinates and cached tiles; reports unaffected (geocoding is enrichment, not required). | Banner "Map temporarily limited". |

---

## 6. Audit logging

**Append-only**, hash-chained records (`prevHash`/`hash`); the application DB user has insert/read only on this collection; no update/delete routes exist (SD-4).

Each entry: `actorId`, `actorRole`, `action`, `targetType/Id`, `summary` (non-PII diff), `ip`, `userAgent`, `requestId`, `at`.

**Audited actions (minimum):**

| Domain | Actions |
|---|---|
| Auth | staff login success/failure, MFA enrol/reset, password change/reset, session revoke, lockout |
| Accounts | staff create / disable / role change, citizen suspend/unsuspend, root-admin creation (CLI also logs) |
| Privacy | **reveal-reporter** (with reason), audit-log export, data export/delete requests |
| Reports | verify, reject, duplicate, forward, status overrides |
| Zones | create draft, edit, submit, approve, return, amend, lift, expire (worker) |
| Alerts | draft, issue (with audience snapshot counts), update, all-clear, correction, resend |
| Police | assign, reassign, priority change, escalate, close, reopen, station/jurisdiction edits |
| Config | categories, templates, thresholds, retention settings |

Viewing is restricted to Gov Admin (government log) and Police Admin (police log); each view/export is itself an audited event.

---

## 7. Threats and mitigations (summary)

| Threat | Mitigation |
|---|---|
| Privilege escalation via registration payload | Server-assigned role; schema without role; test coverage. |
| Insider issues false mass alert | Four-eyes zone approval, critical two-step confirm, audience preview, audit, correction path, MFA. |
| Stolen staff credentials | MFA, short sessions, lockout, anomaly alerts, instant disable. |
| NoSQL injection | Zod strict, `sanitizeFilter`, no raw operators from users. |
| IDOR on reports/cases | Row-level scoping in every query; tests per role. |
| Mass false reports / DoS | Rate limits, phone verification, abuse scoring, queue priorities. |
| Malicious media | Type/size limits, Cloudinary moderation options, never executed server-side. |
| Location tracking of citizens | Consent, TTL, single record, counts-only dashboards. |
| Replay of alert/issue requests | Idempotency keys; alert immutability. |
| Token theft on dashboards | HttpOnly cookies or in-memory + rotation, CSP, short TTL. |
| Supply-chain compromise | Lockfile, audits, minimal deps, CI secret scanning. |
| Data leak through logs/analytics | Redaction, no third-party analytics SDKs on mobile without review. |
