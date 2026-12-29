# SafeAlert — System Architecture

**Status:** DRAFT v0.1 — awaiting approval. See [SRS.md](./SRS.md) for requirements (`FR-*`, `NFR-*`, `GR-*`).

Contents: 1 System context · 2 Components & deployment · 3 Data model · 4 API architecture · 5 Real-time architecture · 6 Workflows (disaster, police) · 7 Geographic emergency alert architecture (incl. Android/iOS limits)

---

## 1. System context

```mermaid
flowchart LR
    subgraph Users
        C[Citizen<br/>React Native app]
        G[Government staff<br/>Admin + Verifier<br/>React dashboard]
        P[Police staff<br/>Admin / Dispatcher / Officer<br/>React dashboard]
    end

    subgraph SafeAlert["SafeAlert platform"]
        API[Express API + Socket.IO]
        W[Background workers]
        DB[(MongoDB replica set)]
        R[(Redis)]
    end

    CL[Cloudinary<br/>media]
    FCM[Firebase Cloud Messaging]
    APNS[Apple APNs]
    GCM[Google Android push]
    MAP[Map tiles / geocoding / routing provider]
    SMS[SMS gateway<br/>OTP + fallback]
    CB[(Future: telecom<br/>cell-broadcast gateway)]

    C <-->|HTTPS + WSS| API
    G <-->|HTTPS + WSS| API
    P <-->|HTTPS + WSS| API
    C -->|signed direct upload| CL
    G -->|reads media URLs| CL
    API --> DB
    API --> R
    W --> DB
    W --> R
    W --> FCM
    FCM --> APNS --> C
    FCM --> GCM --> C
    W --> SMS
    API -. validates assets .-> CL
    C --> MAP
    G --> MAP
    P --> MAP
    W -. optional seam .-> CB
```

**Redis is an addition to the mandated stack** (see [ROADMAP §3, D1](./ROADMAP_AND_RISKS.md)). It is needed for (a) the Socket.IO adapter when more than one API instance runs, (b) a durable job queue for alert fan-out, escalation timers and retries, and (c) a shared rate-limit store. Without it the system works only as a single instance and loses queued alert jobs on restart, which is not acceptable for emergency alerts.

---

## 2. Components and deployment

### 2.1 Repository layout (npm workspaces)

```
apps/
  backend/        Express + Socket.IO + workers (same codebase, separate entrypoints)
  citizen-app/    React Native (TypeScript)
  gov-dashboard/  React + Tailwind
  police-dashboard/ React + Tailwind
packages/
  shared/         Zod schemas, enums, permission table, API types, GeoJSON helpers
  ui/             Shared dashboard components (map editor, tables) — added when the 2nd dashboard starts
```

### 2.2 Backend module boundaries (modular monolith)

```mermaid
flowchart TB
    subgraph HTTP["API layer (routes → controllers → validators)"]
        AUTH[auth]
        USERS[users / staff]
        REPORTS[reports + media]
        GOVMOD[hazards: events, zones]
        ALERTS[alerts]
        POLICE[police: stations, cases]
        NOTIF[devices / notifications]
        AUDIT[audit]
    end
    subgraph DOMAIN["Domain services (business rules, state machines)"]
        RBAC[permissions + scoping]
        SM[state machines]
        GEO[geo service: validate polygon, audience query, routing]
        FAN[alert fan-out planner]
    end
    subgraph INFRA["Infrastructure"]
        MODELS[Mongoose models]
        QUEUE[BullMQ queues]
        PUSH[FCM adapter]
        MEDIA[Cloudinary adapter]
        SOCK[Socket.IO gateway]
        SMSAD[SMS adapter]
    end
    HTTP --> DOMAIN --> INFRA
    SOCK --> DOMAIN
    QUEUE --> DOMAIN
```

Rules: controllers contain no business logic; domain services never import Express; external providers are behind adapters so tests substitute fakes (no real FCM/Cloudinary calls in tests).

### 2.3 Runtime topology

```mermaid
flowchart LR
    LB[Load balancer / TLS] --> A1[API + Socket.IO #1]
    LB --> A2[API + Socket.IO #2]
    A1 & A2 --> RD[(Redis<br/>adapter, queues, rate limits)]
    A1 & A2 --> M[(MongoDB replica set<br/>primary + 2 secondaries)]
    WK[Worker pool<br/>fan-out, escalations, expiry, retries] --> RD
    WK --> M
    WK --> FCM[FCM]
```

Environments: `local` (docker-compose: mongo replica set, redis), `staging`, `production`. Secrets come from environment variables / a secrets manager; **no keys are committed or invented** — `.env.example` lists names only.

---

## 3. Data model

### 3.1 Entity relationships

```mermaid
erDiagram
    USER ||--o{ SESSION : "has refresh sessions"
    USER ||--o{ DEVICE : "registers"
    USER ||--o| USER_LOCATION : "last known"
    USER ||--o{ REPORT : "submits (citizen)"
    USER ||--o| OFFICER_PROFILE : "if officer/dispatcher"
    REPORT ||--o{ MEDIA : "has"
    REPORT ||--o{ TIMELINE_EVENT : "history"
    REPORT }o--o| HAZARD_EVENT : "evidence for (disaster)"
    REPORT ||--o| POLICE_CASE : "spawns (police)"
    HAZARD_EVENT ||--o{ HAZARD_ZONE : "has versions/zones"
    HAZARD_ZONE ||--o{ ALERT : "targeted by"
    ALERT ||--o{ ALERT_DELIVERY : "per recipient"
    ALERT_DELIVERY }o--|| USER : "to"
    ALERT_DELIVERY }o--o| DEVICE : "via"
    POLICE_STATION ||--o{ POLICE_CASE : "owns"
    POLICE_STATION ||--o{ OFFICER_PROFILE : "staffed by"
    POLICE_CASE ||--o{ CASE_ASSIGNMENT : "assigned"
    CASE_ASSIGNMENT }o--|| USER : "officer"
    POLICE_CASE ||--o{ TIMELINE_EVENT : "history"
    CATEGORY ||--o{ REPORT : "classifies"
    USER ||--o{ AUDIT_LOG : "actor"
```

### 3.2 Key collections (fields that matter architecturally)

| Collection | Key fields | Indexes / notes |
|---|---|---|
| **User** | `role`, `orgType` (`citizen`/`government`/`police`), `phone` (normalised E.164, unique sparse), `email` (unique sparse), `passwordHash` (bcrypt), `status` (`active`/`disabled`/`suspended`), `mfa{enabled, secretEnc}`, `mustChangePassword`, `stationIds[]` (police scope), `language`, `homeArea{districtCode, municipalityCode}`, `createdBy` | `role` and `orgType` are server-assigned; `select:false` on `passwordHash`/`mfa.secretEnc`. |
| **Session** | `userId`, `deviceId`, `familyId`, `refreshTokenHash`, `expiresAt`, `revokedAt`, `replacedBy` | TTL on `expiresAt`. Reuse of a rotated token revokes the whole `familyId`. |
| **Device** | `userId`, `platform`, `fcmToken`, `appVersion`, `permissions{notifications, criticalAlerts, locationMode, batteryOptimized}`, `lastSeenAt` | Unique on `fcmToken`; stale tokens pruned on FCM `UNREGISTERED`. The permission snapshot drives honest "what will reach you" messaging (FR-CIT-035). |
| **UserLocation** | `userId`, `location` (GeoJSON Point), `accuracyMeters`, `capturedAt`, `source` | **2dsphere** on `location`; TTL on `capturedAt` (retention window). One upserted doc per user — **not** a trail. Written only with the user's location consent. |
| **Report** | `kind` (`police`/`disaster`), `categoryCode`, `description`, `location` (Point), `accuracyMeters`, `locationSource`, `status`, `reporterId`, `reporterPseudonym`, `idempotencyKey`, `hazardEventId?`, `policeCaseId?`, `isSos` | **2dsphere** on `location`; unique `(reporterId, idempotencyKey)`; compound `(kind, status, createdAt)`. **No polygon/area field exists** (GR-2). |
| **Media** | `reportId`, `uploaderId`, `cloudinaryPublicId`, `resourceType`, `secureUrl`, `bytes`, `durationSec`, `status` | Unique `cloudinaryPublicId`. Only attached after server-side verification. |
| **TimelineEvent** | `subjectType`/`subjectId`, `actorId`, `type`, `from`, `to`, `note`, `at` | Append-only; powers the citizen-visible timeline (with a `visibility` flag: `public-to-reporter` or `internal`). |
| **HazardEvent** | `type`, `title`, `severity`, `status`, `reportIds[]`, `createdBy` | |
| **HazardZone** | `hazardEventId`, `version`, `geometry` (Polygon/MultiPolygon), `status`, `validFrom`, `validUntil`, `areaKm2`, `draftedBy`, `approvedBy`, `approvedAt`, `returnComment`, `supersedes` | **2dsphere** on `geometry`; `approvedBy ≠ draftedBy` enforced in service **and** by a validator. Approved versions are immutable; edits create a new version. |
| **Alert** | `kind` (`alert`/`update`/`all_clear`/`correction`), `level` (`critical`/`advisory`/`info`), `zoneIds[]`, `title{ne,en}`, `body{ne,en}`, `instructions{ne,en}`, `issuedBy`, `issuedAt`, `expiresAt`, `relatedAlertId`, `audienceSnapshot{inside, outside}`, `status` | Immutable once issued (changes are new `update`/`correction` alerts). |
| **AlertDelivery** | `alertId`, `userId`, `deviceId`, `audience` (`inside`/`outside`), `channel`, `status` (`queued/sent/failed/dropped`), `attempts`, `fcmMessageId`, `error` | Unique `(alertId, deviceId)` → idempotent fan-out. Stored per recipient for reliability reporting; **not** exposed with identities in dashboards. |
| **PoliceStation** | `name`, `location` (Point), `jurisdiction` (Polygon, optional), `contact`, `status` | **2dsphere** on both geo fields. |
| **OfficerProfile** | `userId`, `stationId`, `badgeNo`, `onDuty`, `lastLocation`, `lastLocationAt` | Location written only while `onDuty`. |
| **PoliceCase** | `reportId`, `stationId`, `priority`, `status`, `dispatcherId`, `outcomeCode`, `closedBy`, `slaDeadlines{ack, assign}`, `sourceHazardEventId?` | `(stationId, status, priority, createdAt)` index for the queue. |
| **CaseAssignment** | `caseId`, `officerId`, `role` (`primary`/`support`), `assignedBy`, `assignedAt`, `acknowledgedAt`, `status` | |
| **Category** | `code`, `kind`, `name{ne,en}`, `defaultPriority`, `active` | Config, edited by admins. |
| **AuditLog** | `actorId`, `actorRole`, `action`, `targetType`, `targetId`, `summary`, `ip`, `userAgent`, `at`, `prevHash`, `hash` | Append-only; hash chain makes tampering detectable; DB user for the app has **insert+find only** on this collection. |

### 3.3 Geospatial conventions

- GeoJSON `[lng, lat]`, WGS84, `2dsphere` indexes (never legacy coordinate pairs).
- Query patterns: `$geoWithin: {$geometry: zone}` (audience), `$geoIntersects` (jurisdiction), `$geoNear` (nearest station).
- Zone geometry validated before save: closed ring, ≥ 4 positions, CCW exterior ring, no self-intersection, within a Nepal bounding polygon, `areaKm2` in configured range, vertex count cap (e.g. ≤ 2 000) to protect the audience query.
- Coordinates in API responses to the public are rounded; staff see full precision.

---

## 4. API architecture

### 4.1 Conventions

| Topic | Decision |
|---|---|
| Base path | `/api/v1`, versioned; breaking change → `/v2`. |
| Style | Resource-oriented REST, JSON. Realtime is a supplement (§5), never the only way to get data. |
| Validation | Zod schema per route for `params`, `query`, `body`; unknown keys stripped/rejected; schemas live in `packages/shared` so clients reuse them. |
| Success envelope | `{ "success": true, "data": …, "meta"?: {…} }` |
| Error envelope | `{ "success": false, "error": { "code", "message", "details"?, "requestId" } }` — stable machine `code`s (`AUTH_INVALID_CREDENTIALS`, `VALIDATION_FAILED`, `FORBIDDEN`, `CONFLICT_STATE`, `RATE_LIMITED`, …). No stack traces to clients. |
| Pagination | Cursor-based (`?limit=&cursor=`), max limit enforced. |
| Idempotency | `Idempotency-Key` header required on report create, SOS, alert issue; stored with response for 24 h. |
| Concurrency | State transitions use optimistic concurrency (`version` field / conditional update) so two dispatchers cannot both assign the same case. |
| AuthN | `Authorization: Bearer <access JWT>`; token carries `sub`, `role`, `org`, `aud` (per client app), `jti`. |
| AuthZ | `requirePermission('report:verify')` + row-level scoping inside services (station, own, org). |
| Rate limiting | Global + stricter per-route (login, OTP, report create, SOS) keyed by IP and user. |
| Time | ISO-8601 UTC strings. |
| Docs | OpenAPI generated from the Zod schemas. |

### 4.2 Endpoint map (first-pass, by module)

**Auth** — `POST /auth/register` (citizen only) · `POST /auth/verify-otp` · `POST /auth/login` · `POST /auth/staff/login` (+MFA step) · `POST /auth/refresh` · `POST /auth/logout` · `POST /auth/logout-all` · `POST /auth/password/forgot|reset` · `POST /auth/mfa/enroll|verify`

**Me / devices** — `GET|PATCH /me` · `DELETE /me` · `PUT /me/location` (consented ping) · `POST|DELETE /me/devices` (FCM token + permission snapshot) · `GET|PATCH /me/preferences`

**Reports (citizen)** — `POST /media/signatures` · `POST /reports` · `POST /sos` · `GET /reports/mine` · `GET /reports/mine/:id` · `POST /reports/mine/:id/cancel` · `POST /reports/mine/:id/info`

**Public read** — `GET /alerts/active` (approved, published only) · `GET /alerts/:id` · `GET /zones/active` (approved outlines only) · `GET /categories`

**Government** — `GET /gov/reports` · `GET /gov/reports/:id` · `POST /gov/reports/:id/verify|reject|request-info|mark-duplicate|forward` · `POST /gov/reports/:id/reveal-reporter` (audited)
`POST|GET|PATCH /gov/hazard-events` · `POST /gov/hazard-events/:id/zones` (draft) · `PATCH /gov/zones/:id` (draft only) · `POST /gov/zones/:id/submit` · `POST /gov/zones/:id/approve|return` · `POST /gov/zones/:id/lift` · `GET /gov/zones/:id/audience-preview`
`POST /gov/alerts` (draft) · `POST /gov/alerts/:id/issue` · `POST /gov/alerts/:id/all-clear|update|correction` · `GET /gov/alerts/:id/deliveries` (aggregates)
`POST|GET|PATCH /gov/staff` · `GET /gov/audit-logs` · `GET /gov/analytics/*`

**Police** — `GET /police/cases` (queue, scoped) · `GET /police/cases/:id` · `POST /police/cases/:id/triage|assign|reassign|acknowledge|status|note|resolve|close|reopen|escalate` · `POST /police/cases/:id/reveal-reporter` (audited)
`GET|POST|PATCH /police/stations` · `PUT /police/stations/:id/jurisdiction` · `GET|POST|PATCH /police/staff` · `PUT /police/duty` (officer on/off duty + location) · `GET /police/audit-logs` · `GET /police/analytics/*`

**Ops** — `GET /health` · `GET /health/ready`

### 4.3 Pipeline for every request

```mermaid
flowchart LR
    A[Request] --> B[requestId + logger]
    B --> C[helmet, CORS allowlist, body limit]
    C --> D[rate limiter]
    D --> E[authenticate JWT]
    E --> F[authorize permission]
    F --> G[Zod validate]
    G --> H[controller → service<br/>row-level scope + state machine]
    H --> I[audit if sensitive]
    I --> J[response envelope]
    H -. error .-> K[central error handler → error envelope]
```

---

## 5. Real-time communication architecture

**Principle:** REST is the source of truth; Socket.IO pushes *change notifications* and small payloads; FCM covers users with no live socket. A client that missed events recovers with a REST catch-up call, so a dropped socket never loses information.

### 5.1 Namespaces, rooms, authentication

| Namespace | Who | Rooms (server-assigned on connect; clients cannot join arbitrary rooms) |
|---|---|---|
| `/citizen` | citizens | `user:{id}` |
| `/government` | gov admin, verifier | `gov:verifiers`, `gov:admins`, `hazard:{id}` (while viewing) |
| `/police` | admin, dispatcher, officer | `station:{id}` per assigned station, `officer:{id}`, `police:admins` |

- Handshake carries the **access token**; the server verifies signature, expiry, role and `aud` for that namespace, and **disconnects the socket when the token expires or the session is revoked** (client reconnects after refreshing).
- No client-to-room broadcast: clients only emit a small allow-listed set of events (`ack`, `presence`, `officer:location`), each validated with Zod and permission-checked.
- Multi-instance: `@socket.io/redis-adapter`.

### 5.2 Event catalog (server → client)

| Event | Namespace / room | Payload (sketch) |
|---|---|---|
| `report:status_changed` | `/citizen` `user:{id}` | `{reportId, status, publicMessage?}` |
| `alert:issued` | `/citizen` (online users) — *in addition to* FCM | `{alertId, level, audience}` |
| `alert:updated` / `alert:all_clear` | `/citizen`, `/government`, `/police` | `{alertId, kind}` |
| `report:new` | `/government` `gov:verifiers` | `{reportId, category, createdAt}` (no PII) |
| `zone:pending_approval` | `/government` `gov:admins` | `{zoneId, draftedBy}` |
| `case:new` / `case:sos` | `/police` `station:{id}` | `{caseId, priority, isSos}` |
| `case:assigned` | `/police` `officer:{id}` + `station:{id}` | `{caseId, assignmentId}` |
| `case:updated` | `/police` `station:{id}` | `{caseId, status, version}` |
| `case:escalated` | `/police` `police:admins` | `{caseId, reason}` |
| `officer:location` | `/police` `station:{id}` | `{officerId, point, at}` (on-duty only) |
| `sos:location` | `/police` `station:{id}` | `{caseId, point, accuracy, at}` |

Payloads are intentionally thin; clients refetch details over REST (which re-applies authorization). Every event carries a monotonically increasing `seq` per room so clients can detect gaps and call `GET …?since=seq`.

### 5.3 Delivery matrix

```mermaid
flowchart TD
    E[Domain event] --> S{User has live socket?}
    S -- yes --> SK[Socket.IO event]
    S -- no --> P[FCM push]
    SK --> ACK{ack within timeout?}
    ACK -- no --> P
    ACK -- yes --> DONE[done]
    P --> DONE
```

**Alerts are exempt from this optimisation:** a critical alert is *always* sent over FCM, whether or not a socket is connected, because a connected socket does not imply the user can see or hear the app (backgrounded, muted).

---

## 6. Workflows

### 6.1 Disaster reporting and verification

#### Report states

```mermaid
stateDiagram-v2
    [*] --> submitted
    submitted --> under_review: verifier opens / auto-assigned
    submitted --> cancelled: citizen cancels
    under_review --> needs_info: verifier asks reporter
    needs_info --> under_review: reporter replies / timeout
    under_review --> verified: verifier verifies
    under_review --> rejected: reason required
    under_review --> duplicate: linked to other report
    under_review --> forwarded: sent to police (or police → gov)
    verified --> linked_to_event: attached to HazardEvent
    linked_to_event --> [*]
    rejected --> [*]
    duplicate --> [*]
    forwarded --> [*]
    cancelled --> [*]
```

`verified` means "an official judged the report credible". It **does not** create an area, a zone, or an alert.

#### End-to-end sequence

```mermaid
sequenceDiagram
    autonumber
    actor C as Citizen
    actor V as Gov Verifier
    actor A as Gov Admin (approver)
    participant API
    participant DB as MongoDB
    participant Q as Queue/Workers
    C->>API: POST /reports (kind=disaster, point + accuracy)
    API->>DB: Report(status=submitted)
    API-->>V: socket report:new (no PII)
    V->>API: GET /gov/reports/:id (reporter masked)
    V->>API: POST …/verify
    V->>API: POST /gov/hazard-events (attach verified reports)
    V->>API: POST /gov/hazard-events/:id/zones (draw polygon)
    Note over V,API: Polygon is drawn by a human on the map.<br/>Report points are reference markers only (GR-2).
    API->>API: validate geometry (closed, simple, in Nepal, area limits)
    V->>API: GET …/audience-preview (counts only)
    V->>API: POST /gov/zones/:id/submit
    API-->>A: socket zone:pending_approval
    A->>API: POST /gov/zones/:id/approve
    API->>API: enforce approvedBy ≠ draftedBy, freeze version
    A->>API: POST /gov/alerts (select approved zone, compose)
    A->>API: POST /gov/alerts/:id/issue (Idempotency-Key, 2-step confirm if critical)
    API->>Q: enqueue fan-out job
    Q->>DB: compute audience from zone polygon
    Q->>Q: FCM batches (inside = critical, outside = informational)
    API->>DB: audit log entries for every step
```

#### Zone lifecycle

```mermaid
stateDiagram-v2
    [*] --> draft
    draft --> pending_approval: submit (drafter)
    pending_approval --> approved: approve (different Gov Admin)
    pending_approval --> draft: returned with comment
    approved --> superseded: amended → new version approved
    approved --> lifted: all-clear / admin lifts
    approved --> expired: validUntil reached (worker)
    lifted --> [*]
    expired --> [*]
    superseded --> [*]
```

An **amendment** (enlarging, shrinking, or shifting a zone) is a new `draft` version that goes through the full approval cycle; the previous version stays active until the new one is approved, so there is never a window with no authoritative geometry. An urgent-correction fast path (Government Admin only, with a mandatory reason, still four-eyes) is a **[DECISION D5]**.

### 6.2 Police case assignment and resolution

#### Case states

```mermaid
stateDiagram-v2
    [*] --> new: report/SOS routed to station
    new --> triaged: dispatcher sets priority/category
    new --> rejected: not actionable (reason)
    triaged --> assigned: officer(s) assigned
    assigned --> acknowledged: officer ack
    assigned --> triaged: ack timeout / officer declines → reassign
    acknowledged --> en_route
    en_route --> on_scene
    on_scene --> resolved: officer outcome code
    resolved --> closed: dispatcher/admin review
    resolved --> on_scene: review sends back
    closed --> reopened: reason required
    reopened --> triaged
    new --> escalated: SLA breach / out-of-jurisdiction
    triaged --> escalated
    escalated --> triaged: taken by other station/admin
    rejected --> [*]
    closed --> [*]
```

SOS cases skip the `triaged` wait: they appear at the top of the queue with sound, and the **priority is `critical` by default**; the dispatcher may assign directly from `new`.

#### Sequence

```mermaid
sequenceDiagram
    autonumber
    actor C as Citizen
    actor D as Dispatcher
    actor O as Officer
    participant API
    participant DB
    participant W as Worker (timers)
    C->>API: POST /reports (kind=police) or /sos
    API->>DB: Report + PoliceCase(new)
    API->>API: station = $geoIntersects(jurisdiction) else $geoNear(nearest)
    API-->>D: socket case:new / case:sos (station room)
    API->>W: schedule ack-timer (SOS: 60 s, others: configurable)
    D->>API: POST …/triage {priority, category}
    D->>API: POST …/assign {officerId}
    Note over API,DB: Conditional update on case.version<br/>prevents double-assignment
    API-->>O: socket + FCM case:assigned
    O->>API: POST …/acknowledge
    API-->>C: status "A responder has been assigned"
    O->>API: POST …/status {en_route | on_scene}
    O->>API: POST …/note (+ media)
    O->>API: POST …/resolve {outcomeCode}
    D->>API: POST …/close
    API-->>C: sanitized outcome message
    alt ack timer fires
        W->>API: escalate: re-notify → Police Admin
    end
```

#### Rules
- A dispatcher sees only cases of their station(s); an officer only cases assigned to them (row-level scope).
- Reassignment and priority changes are timeline events and audit entries.
- Citizen-visible text is a controlled vocabulary + optional short sanitized message; internal notes and officer identities are never shown to citizens.
- Disaster-related police support requests from government are cases with `sourceHazardEventId`; police see the **approved** zone as context, never raw reporter data from the verification queue.

---

## 7. Geographic emergency alert architecture

### 7.1 Design principles

1. **Geometry authority (GR-1…GR-4).** Only an `approved`, unexpired `HazardZone` can define an audience. Reports contribute zero geometry.
2. **Two audiences, two experiences.** *Inside* → targeted, high-priority, interrupting. *Outside* → ordinary, non-interrupting.
3. **Honest about uncertainty.** A phone's last known position can be stale or wrong. The system classifies location *freshness* and tells officials the audience counts and caveats before they issue.
4. **Reliability over cleverness.** At-least-once delivery, idempotent per device, visible delivery status, retry, and a correction path.
5. **Privacy.** Targeting happens server-side; officials see counts, not people. User locations expire.

### 7.2 Alert levels and who receives what

| Level | Meaning | Inside approved zone | Outside zone |
|---|---|---|---|
| `critical` | Imminent danger to life (evacuate, shelter) | **Critical push**: max OS priority, alarm-class sound where the OS/permissions allow, full-screen in-app takeover when opened, repeated until acknowledged (bounded) | **Informational** push (default sound, normal priority, no takeover): "Alert in <district>: <summary>" |
| `advisory` | Elevated risk, prepare | High-priority push, standard alert sound | Informational |
| `info` | General/follow-up (incl. all-clear) | Normal push | Normal push |

**Informational ≠ silent.** Outside-zone users still get a visible notification (so people with relatives nearby are informed) but it does not use critical channels, bypass flags, or repeats.

### 7.3 Audience computation

```mermaid
flowchart TD
    I[Issue alert for approved zone version Z] --> V{Zone approved and unexpired?}
    V -- no --> X[Reject: 409 CONFLICT_STATE]
    V -- yes --> S1[Snapshot Z geometry + version into alert]
    S1 --> Q1["Query UserLocation: $geoWithin Z AND capturedAt ≥ now − T_fresh"]
    Q1 --> IN[INSIDE set → devices with FCM token]
    S1 --> Q2["Query Users: subscribers whose district/municipality overlaps Z<br/>and NOT in INSIDE set"]
    Q2 --> OUT[OUTSIDE set]
    S1 --> Q3["Stale set: last location inside Z but older than T_fresh"]
    Q3 --> POL{Per-alert policy D3}
    POL -- include as inside --> IN
    POL -- treat as outside --> OUT
    IN --> P1[Plan batches: critical payload]
    OUT --> P2[Plan batches: informational payload]
    P1 & P2 --> J[Enqueue idempotent jobs keyed alertId+deviceId]
```

- `T_fresh` default **15 min** for `critical`, configurable; users with unknown location fall to the OUTSIDE set based on registered home area.
- **Stale-location policy [DECISION D3].** Proposed default: users whose last position is *inside* the zone and ≤ 60 min old are treated as inside (over-warning a person who just left is cheaper than missing one who is still there); beyond that they are outside. The approver sees these counts separately in the preview before confirming.
- **Preview-before-issue:** `inside`, `stale-inside`, `outside` counts are shown, plus the **percentage of registered devices that have no usable location or whose permissions block critical delivery** — an honest coverage indicator.
- Geo query uses the `2dsphere` index on `UserLocation.location`; vertex count and area limits (§3.3) keep it fast.

### 7.4 Keeping user locations usable without over-collecting

| Mechanism | Detail |
|---|---|
| Consent | Explicit, revocable, explained: "Share my location so SafeAlert can warn me if I am in a danger zone." Off → user still receives informational alerts for their home area. |
| Foreground | Ping when the app is opened / resumed / moves significantly. |
| Background (optional) | Android: background location permission (separate runtime grant, Play review & declaration); iOS: "Always" authorization with **significant-location-change** monitoring (coarse, battery-friendly; may relaunch the app). Neither is required for the app to function. |
| Precision | Server stores one point + accuracy per user; coarse enough accuracy is acceptable for zone membership. |
| Retention | TTL-expire pings; one record per user, overwritten. |
| On-device second check | Active approved zones (outline + validity) are fetched by the app. When *any* alert push arrives, the app checks the device's current position against the polygon locally and, if inside, upgrades its in-app presentation to the critical takeover — covers users whose server-side location was stale. (A local upgrade cannot override OS sound/DND rules; §7.9.) |

Device geofencing of zone polygons is **not** the primary mechanism: iOS limits an app to 20 monitored regions and Android to 100, and neither handles arbitrary polygons natively.

### 7.5 Delivery pipeline

```mermaid
sequenceDiagram
    autonumber
    participant Admin as Gov Admin
    participant API
    participant Q as Queue
    participant W as Worker
    participant DB
    participant FCM
    participant Dev as Device
    Admin->>API: POST /gov/alerts/:id/issue (Idempotency-Key)
    API->>DB: alert status=issued, audienceSnapshot, audit
    API->>Q: enqueue plan-fanout(alertId)
    Q->>W: plan-fanout
    W->>DB: audience queries (§7.3)
    W->>DB: insert AlertDelivery rows (queued), unique(alertId, deviceId)
    loop batches (e.g. 500)
        W->>FCM: send (critical payload for INSIDE, informational for OUTSIDE)
        FCM-->>W: per-message result
        W->>DB: mark sent / failed (+ error code)
    end
    FCM->>Dev: push
    Dev-->>API: POST /alerts/:id/receipt (delivered/opened) — best effort
    W->>Q: retry failed with backoff (transient), prune UNREGISTERED tokens
    Note over W,DB: Parallel in-band channels: Socket.IO to online users,<br/>and "active alerts" REST for any app open
```

**Fallbacks and redundancy**
1. FCM push (primary).
2. Socket.IO to connected clients (supplementary, never a substitute).
3. In-app **active alerts banner** fetched on app open/resume (works even if push was blocked).
4. Optional SMS for *critical-inside* recipients whose push failed or whose device has critical delivery disabled **[DECISION D2/D7]** — cost and gateway required.
5. Future: cell-broadcast seam (§7.8).

### 7.6 Payload design (FCM)

Both audiences use `notification` + `data` messages so the OS can show the notification even if the app process is dead; `data` carries `alertId`, `level`, `audience`, `zoneId`, `kind` and the app fetches full details by REST on open (the push text is a short bilingual summary, so a push never contains private data).

| | INSIDE / critical | OUTSIDE / informational |
|---|---|---|
| FCM `android.priority` | `high` | `normal` (or `high` for advisory-inside) |
| Android channel | `critical_alerts` (max importance, alarm audio attributes, vibration) | `general_alerts` (default) |
| APNs headers | `apns-priority: 10`, `apns-push-type: alert` | `apns-priority: 5` or 10 |
| APNs payload | `interruption-level: critical`, `sound: {critical: 1, name, volume}` *(only if entitlement granted; otherwise `time-sensitive`)* | `interruption-level: active` |
| Repeat | Re-notify up to N times until user acknowledges | none |
| TTL | until alert expiry | until alert expiry |
| Collapse key | `alertId` (updates replace) | `alertId` |

The server tags each device's **capability** (`criticalCapable`) from the permission snapshot, so it picks the strongest payload the device can actually honour and records the downgrade.

### 7.7 Update, all-clear and correction

- Alerts are immutable. **Update**, **all-clear** and **correction** are new alerts linked via `relatedAlertId`, sent to the same recipients (union of original deliveries ∪ users now inside), and collapse/replace the original notification on the device.
- **Wrong alert issued:** a Government Admin issues a *correction* immediately (it skips nothing in the audit trail). A zone that was wrong is *lifted*, not edited.
- **Expiry worker** lifts zones and marks alerts expired at `validUntil`; clients drop expired alerts from "active".

### 7.8 Seam for cell broadcast (future)

`NotificationChannel` is an interface (`fcm`, `socket`, `sms`, later `cell_broadcast`). Cell broadcast needs a telecom/government gateway, uses cell sectors (not polygons) — the adapter would translate an approved zone polygon into the covering sector list. This is out of scope now but is the **only channel that reaches phones without the app and bypasses user silent/DND settings under OS emergency-alert rules**, so the architecture does not preclude it and the roadmap flags it.

### 7.9 Android and iOS limitations (what an app *cannot* do)

> **Bottom line:** a third-party app **cannot guarantee** an audible alert on a muted phone, **cannot override** the user's Do Not Disturb/Focus choices without explicit OS-level grants, and **must not be marketed as a replacement** for national emergency broadcast systems. SafeAlert maximises what each OS permits and tells users plainly what is and isn't enabled.
> Platform behaviour changes between OS versions and OEMs — everything below **must be re-verified on real devices and against current Apple/Google documentation and policies** before launch (this is a Chunk 12 acceptance item).

#### Android

| Topic | Reality | Our approach |
|---|---|---|
| Notification permission | Android 13+ requires runtime `POST_NOTIFICATIONS`; if denied, nothing is shown. | Onboarding explains why; device snapshot records denial; in-app banner + SMS fallback. |
| Notification channels (8.0+) | The app sets a channel's importance/sound **at creation**; afterwards only the **user** can change it, and the app cannot raise it again. | Create `critical_alerts` correctly on first launch (versioned channel IDs if the config must change); deep-link users to the channel settings if they muted it. |
| Silent / vibrate mode | A standard notification sound follows the ringer/notification volume and is muted in silent mode. A channel using **alarm audio attributes** plays on the *alarm* stream, which is typically **not** silenced by the ringer switch — but behaviour is OEM-dependent and the user can still set alarm volume to 0. | Use alarm-class audio attributes on the critical channel; disclose limitations; Play-policy-compliant use only (reserve for genuine emergencies). |
| Do Not Disturb | By default DND suppresses notification sound/visuals. A channel can **bypass DND** only if the user enables "Override Do Not Disturb" for that channel or grants the app Notification-Policy (DND) access. Apps cannot self-grant. | Request DND access/ guide user to enable channel override **with clear justification**; never nag. |
| Full-screen intents | From Android 14, `USE_FULL_SCREEN_INTENT` is restricted to calling/alarm-type apps by default and is Play-declared; users can revoke. | Don't rely on it. Takeover happens when the user opens/taps the alert. |
| Doze / App Standby / OEM battery managers | Aggressive background killing (common on Xiaomi, Oppo, Vivo, Huawei, some Samsung modes) can delay or block pushes; **high-priority FCM** gets through Doze, but deprioritisation can occur if high-priority messages don't result in a user-visible notification. | Always show a visible notification for high-priority messages; in-app guidance for battery-optimisation exemption per OEM; monitor delivery stats. |
| Background location | Needs a separate runtime grant (Android 10+/11+ two-step) and a Play Console declaration; reviewers scrutinise justification. | Optional feature, strongly explained; app works without it. |
| System emergency alerts | Cell-broadcast / Wireless Emergency Alerts are OS-level and **unavailable to apps**. | Section 7.8 seam. |

#### iOS

| Topic | Reality | Our approach |
|---|---|---|
| Notification permission | User must allow notifications. | Onboarding; fallback in-app + SMS. |
| **Critical Alerts** | Play sound **even in silent mode, DND and Focus**. Requires the `com.apple.developer.usernotifications.critical-alerts` **entitlement, which Apple grants only on request** (for e.g. health/safety/public-safety apps) *and* the user's explicit opt-in for Critical Alerts in the permission prompt/Settings. | **Apply early** (long, uncertain lead time → roadmap risk R2). Without it, fall back to Time Sensitive. |
| **Time Sensitive** | `interruption-level: time-sensitive` can break through Focus/scheduled summary (user can turn it off per app) but **does not override the silent switch / mute**. No special approval, needs the capability. | Fallback tier for `critical`/`advisory` when Critical Alerts is unavailable. |
| Custom sounds | Must be bundled, short (≤ 30 s). | Ship a distinct alert tone (accessible). |
| Background execution | Apps cannot loop an alarm in the background; silent/background pushes are throttled and not guaranteed. | Rely on notification payload, not background code. |
| Region monitoring | 20-region cap; polygons not supported natively. | Server-side targeting (§7.3). |
| "Always" location | User may downgrade to "While Using" at any time; iOS periodically re-prompts users about background location. | Treat location as best-effort; show coverage in preview. |
| System emergency alerts | Government/carrier alerts are OS-level, unavailable to apps. | Same §7.8 seam. |

#### What we promise users (UX copy rule)

| Device state | What SafeAlert can say |
|---|---|
| Notifications denied | "You will not receive alerts. Turn on notifications to be warned." |
| Alerts on, critical alerts off | "You will get alerts, but they may be silent if your phone is muted or in Do Not Disturb." |
| Critical enabled (iOS entitlement + opt-in / Android channel override) | "Emergency alerts can sound even when your phone is silent." |
| Location off | "We can't tell if you're in a danger zone; you'll receive general alerts for your area." |

---

*End of ARCHITECTURE.md. Security (§14) and error handling (§15) continue in [SECURITY_AND_RELIABILITY.md](./SECURITY_AND_RELIABILITY.md).*
