# SafeAlert — Software Requirements Specification (SRS)

| | |
|---|---|
| **Status** | DRAFT v0.1 — awaiting approval. No application code is written against this document until approved. |
| **Date** | 2026-12-29 |
| **Companion documents** | [ARCHITECTURE.md](./ARCHITECTURE.md) · [SECURITY_AND_RELIABILITY.md](./SECURITY_AND_RELIABILITY.md) · [ROADMAP_AND_RISKS.md](./ROADMAP_AND_RISKS.md) |

Requirement IDs (`FR-…`, `NFR-…`) are stable so later chunks, tests and acceptance criteria can trace back to them. Words **MUST / SHOULD / MAY** follow RFC 2119. Items marked **[DECISION]** need your answer; they are collected in [ROADMAP_AND_RISKS.md §3](./ROADMAP_AND_RISKS.md).

---

## 1. Project objectives and scope

### 1.1 Purpose

SafeAlert lets citizens in Nepal report emergencies (crime, accidents, fire, medical) and natural/man-made disasters (flood, landslide, earthquake damage, etc.), routes each report to the correct authority, and lets authorized officials issue **geographically targeted emergency alerts** based on **officially approved danger zones**.

### 1.2 Objectives

| ID | Objective |
|---|---|
| O1 | Reduce the time from a citizen noticing an emergency to the right authority knowing about it, with an accurate location. |
| O2 | Give police a dispatch workflow (triage → assign → respond → resolve) with a complete audit trail. |
| O3 | Give government a verification workflow so unverified reports never become public alerts. |
| O4 | Warn people actually inside an approved danger zone with high-priority alerts, and everyone else with ordinary information. |
| O5 | Protect citizen privacy: no public exposure of reporter identity or exact personal location. |
| O6 | Remain usable on poor networks (Nepal's hills and mountains): offline-tolerant reporting, small payloads, retries. |

### 1.3 In scope

- **Citizen mobile app** (React Native, Android + iOS).
- **Government administration dashboard** (React web): verification of disaster reports, hazard-zone drawing/approval, alert issuance, staff management, audit review, reports/analytics.
- **Police dashboard** (React web): triage/dispatch, case management, officer assignment, station and jurisdiction management.
- **Backend** (Node.js/Express/TypeScript, MongoDB/Mongoose) with REST, Socket.IO, FCM, Cloudinary.

### 1.4 Out of scope (this release)

| Item | Reason / note |
|---|---|
| Replacing national emergency numbers (e.g. police 100, fire 101, ambulance 102 — **verify current numbers before launch**) | SafeAlert complements, never replaces, them. App MUST offer a one-tap dial fallback. |
| Telecom **cell-broadcast** alerting | The only channel that reliably reaches every handset regardless of app. Requires a government–telecom agreement; the architecture leaves an integration seam (see ARCHITECTURE §7.8). |
| Fire brigade / ambulance / hospital dashboards | Possible later "responder organisation" role; the data model is kept extensible. |
| Payments, social features, public comment threads | Not needed; also a moderation/privacy liability. |
| Offline mesh / satellite messaging | Not feasible in this scope. |

### 1.5 The geographic rule (governs the whole system)

> **GR-1.** A citizen's GPS position on a report is **only the reported incident location** — a single point with an accuracy radius.
> **GR-2.** The system MUST NOT derive an affected area, danger zone, evacuation area, or alert audience from a report's point (no automatic buffer/radius/cluster-hull).
> **GR-3.** An **affected area** exists only as a **hazard-zone polygon drawn by an authorized government official and approved by a second authorized official**.
> **GR-4.** Alert targeting is computed **only** from approved zone polygons. Reports MAY be *displayed* as evidence next to a zone while it is being drawn; they never feed the geometry.

Enforcement: the `HazardZone` collection is the only source of alert geometry; `Report` documents have no area field; the alert service accepts only `zoneId` references to `approved` zones (ARCHITECTURE §7).

### 1.6 Definitions

| Term | Meaning |
|---|---|
| **Report** | A citizen submission describing an incident at a point location. |
| **Police case** | Police-side work item created from a police-type report (or SOS). |
| **Hazard event** | A government-side record of a (suspected) disaster, grouping one or more reports. |
| **Hazard zone** | A GeoJSON polygon/multipolygon defining an affected area, with a lifecycle (draft → approved → lifted). |
| **Alert** | A message issued to an audience derived from approved zone(s). |
| **Inside audience** | Users whose *fresh* location is inside an approved zone. |
| **Outside audience** | Everyone else who is being informed (district/national/follow-up subscribers). |

---

## 2. Roles

Six operational roles, plus one bootstrap mechanism. Roles are scoped to an **organization** (`government` or `police`). Public registration can only ever create `citizen`.

| Role | Org | Summary |
|---|---|---|
| **Citizen** | — | Reports incidents, triggers SOS, receives alerts, tracks own reports. |
| **Government Admin** | government | Manages government staff; approves hazard zones; issues/lifts/corrects alerts; reads audit logs; configures categories and alert templates. |
| **Government Verifier** | government | Reviews disaster reports, links them into hazard events, marks reports verified/rejected, **drafts** hazard-zone polygons. Cannot approve their own drafts or issue alerts. |
| **Police Admin** | police | Manages police staff, stations, jurisdiction polygons and units; views station-wide and cross-station analytics; reviews audit log for police org. |
| **Dispatcher** | police | Triage queue for assigned station(s); assigns officers; reassigns; escalates; closes cases with review. |
| **Police Officer** | police | Receives assignments, acknowledges, updates status, adds field notes/media, resolves. Sees only own assigned cases. |
| *(bootstrap)* **Root Government Admin** | government | The first Government Admin, created **only** by a server-side CLI command run by an operator with host access — never via an HTTP endpoint. Subsequent staff are created by admins. |

**Separation of duties (hard rules):**
- SD-1: The user who drafts a hazard zone MUST NOT approve it (four-eyes).
- SD-2: The user who creates a staff account cannot grant a role higher than their own; Police Admin cannot create government staff and vice versa.
- SD-3: Verifiers cannot issue alerts; Dispatchers cannot create Police Admins.
- SD-4: No role can edit or delete audit logs (append-only; no API for it).

---

## 3. Role-based permission matrix

Legend: ✅ allowed · 🔒 allowed with scope restriction (see notes) · ❌ denied · `own` = records the user created / is assigned to.

### 3.1 Reports and cases

| Capability | Citizen | Gov Admin | Gov Verifier | Police Admin | Dispatcher | Officer |
|---|---|---|---|---|---|---|
| Create report / SOS | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| View own reports and their status | ✅ own | ❌ | ❌ | ❌ | ❌ | ❌ |
| Cancel own report (before acknowledged) | ✅ own | ❌ | ❌ | ❌ | ❌ | ❌ |
| View disaster-type reports (reporter **masked**) | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ |
| Reveal reporter contact (justified, audited) | ❌ | 🔒 ¹ | ❌ | ❌ | ❌ | ❌ |
| Verify / reject disaster report | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ |
| View police-type reports | ❌ | ❌ | ❌ | 🔒 ² | 🔒 ² | 🔒 `own` |
| Reveal reporter contact for a case | ❌ | ❌ | ❌ | 🔒 ³ | 🔒 ³ | 🔒 `own` ³ |
| Triage / prioritise police case | ❌ | ❌ | ❌ | ✅ | 🔒 ² | ❌ |
| Assign / reassign officer | ❌ | ❌ | ❌ | ✅ | 🔒 ² | ❌ |
| Acknowledge / update status of assigned case | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ `own` |
| Close case (final resolution) | ❌ | ❌ | ❌ | ✅ | 🔒 ² | ❌ (officer *resolves*, dispatcher *closes*) |
| Forward report to the other organization | ❌ | ✅ | ✅ | ✅ | ✅ | ❌ |

¹ Gov: only Government Admin, requires a free-text justification, always audited, reporter is notified in-app.
² Limited to the station(s)/jurisdiction(s) the user is assigned to.
³ Needed to call back. Phone is revealed via an audited action, not shipped in list payloads.

### 3.2 Hazard zones and alerts

| Capability | Citizen | Gov Admin | Gov Verifier | Police Admin | Dispatcher | Officer |
|---|---|---|---|---|---|---|
| Create hazard event / link reports | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ |
| Draw / edit **draft** zone polygon | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ |
| Submit draft for approval | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ |
| **Approve** zone (not own draft) | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Amend approved zone (creates new version, re-approval) | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Lift / expire zone | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Compose alert draft | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ |
| **Issue** alert (critical or informational) | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Issue all-clear / correction | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ |
| View approved zones & active alerts (read) | 🔒 ⁴ | ✅ | ✅ | ✅ | ✅ | ✅ |
| View delivery statistics (counts only) | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ |
| Request police support for a zone | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ |

⁴ Citizens see only the **approved, published** zone outline and alert text — never drafts, never other users' data.

### 3.3 Administration

| Capability | Citizen | Gov Admin | Gov Verifier | Police Admin | Dispatcher | Officer |
|---|---|---|---|---|---|---|
| Register publicly | ✅ (citizen only) | ❌ | ❌ | ❌ | ❌ | ❌ |
| Create/disable gov staff accounts | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Create/disable police staff accounts | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ |
| Manage police stations & jurisdiction polygons | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ |
| Manage incident categories, alert templates | ❌ | ✅ | ❌ | ✅ (police categories) | ❌ | ❌ |
| View audit log (own organization) | ❌ | ✅ | ❌ | ✅ | ❌ | ❌ |
| Suspend a citizen account (abuse) | ❌ | ✅ | ❌ | ✅ | ❌ | ❌ |
| Export / analytics | ❌ | ✅ | 🔒 own work | ✅ | ❌ | ❌ |
| Manage own profile, devices, notification prefs | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Delete own account (and personal data per policy) | ✅ | ❌ ⁵ | ❌ ⁵ | ❌ ⁵ | ❌ ⁵ | ❌ ⁵ |

⁵ Staff accounts are disabled, never hard-deleted, so audit trails stay intact.

The matrix is implemented as a single permission table in code (`role → permissions[]`) with route-level `requirePermission()` guards plus **row-level scoping** (station, own, org) in query builders. Tests assert every cell of this matrix.

---

## 4. Functional requirements

### 4.1 Citizen mobile app

**Account & profile**
- FR-CIT-001 Register with phone number (and optional email) + password; phone verified by one-time code **[DECISION D2: SMS provider]**. Registration creates `citizen` role only.
- FR-CIT-002 Login, logout, logout-all-devices, refresh tokens silently, forced re-login on token reuse detection.
- FR-CIT-003 Password reset via verified phone/email.
- FR-CIT-004 Profile: display name, language (Nepali / English), emergency contacts (up to 3), optional home district/municipality.
- FR-CIT-005 Delete account: removes profile PII, pseudonymizes reports retained for public-safety/legal records.

**Reporting**
- FR-CIT-010 Create report: category, optional severity self-assessment, free-text description (Nepali/English, Unicode), location, up to N images / 1 video / 1 audio clip (size & duration limits configurable).
- FR-CIT-011 Location capture: current GPS with displayed accuracy, or manual pin on map. App shows "reported incident location" wording, never "affected area".
- FR-CIT-012 If GPS accuracy is poor (> configurable threshold, e.g. 100 m) or unavailable, the app warns and lets the user adjust the pin; the saved report records `accuracyMeters` and `locationSource` (`gps` | `manual` | `network`).
- FR-CIT-013 **One-tap SOS**: sends an immediate police-type report with current location and minimal required input; app then streams location updates to the case for a bounded time while the user consents.
- FR-CIT-014 **Offline/poor-network queue**: reports are stored locally (text immediately, media uploaded when possible), submitted with an **idempotency key**, and retried with backoff. Media uploads resume independently of the report record.
- FR-CIT-015 Show a clear fallback: "If this is life-threatening, dial <emergency number>" with one-tap dialer, shown before and after submitting.
- FR-CIT-016 Anonymous-to-the-public reporting: reporter identity is never shown to other citizens or in public views. Whether *fully anonymous-to-authorities* reports are allowed is **[DECISION D4]**.
- FR-CIT-017 Duplicate hint: before submit, if there are nearby recent *verified public* events of the same category, offer "Add to existing event" or "This is a new incident" (never blocks submission).

**Tracking**
- FR-CIT-020 "My reports" list with status timeline (submitted → received → verified/assigned → resolved/closed/rejected) and reason text where authorities provide one.
- FR-CIT-021 Receive status-change push notifications and in-app updates over Socket.IO when foregrounded.
- FR-CIT-022 Cancel a report before it is acknowledged; later, may only add information.

**Alerts**
- FR-CIT-030 Receive **critical** alerts when inside an approved zone (see ARCHITECTURE §7) and **informational** notifications otherwise.
- FR-CIT-031 Alerts inbox with active/expired filters, zone outline on map, safety instructions, all-clear and correction messages threaded to the original.
- FR-CIT-032 Map of active approved zones and (optionally) verified public incidents — approximate, no personal data.
- FR-CIT-033 Settings for alert categories/districts; **critical alerts cannot be disabled by the app** (the OS permission is the user's decision; the app explains the consequences).
- FR-CIT-034 Location permission education screens (foreground vs. "always"), notification permission onboarding, battery-optimization guidance (Android OEMs).
- FR-CIT-035 Stale/unsupported-device notice: if critical-alert capability is unavailable (permissions denied, iOS entitlement not granted), the app tells the user plainly what will and will not reach them.

### 4.2 Government administration dashboard

- FR-GOV-001 Login with staff credentials; **MFA (TOTP) required** for all government roles. Forced password change on first login.
- FR-GOV-010 **Verification queue**: disaster-type reports, filterable by status, category, district, time; map + list; duplicate/near-duplicate suggestions (informational only — GR-2).
- FR-GOV-011 Report detail: media, description, reporter pseudonym, reported point + accuracy, reporter history (count of prior verified/rejected reports — a trust signal, no identity).
- FR-GOV-012 Verify, reject (with reason), request more info from reporter, mark duplicate, forward to police.
- FR-GOV-020 **Hazard events**: create event, attach reports, set type (flood, landslide, earthquake, fire, etc.), severity, status, and notes. An event has zero or more zones over time.
- FR-GOV-021 **Zone editor** on a map: draw polygon/multipolygon, edit vertices, import GeoJSON, snap-to-boundary of administrative units (municipality/ward) optional. Reports and satellite/OSM basemap shown as reference layers only.
- FR-GOV-022 Zone validation (server-enforced): valid closed rings, no self-intersection, inside Nepal bounds, area between configurable min and max; areas above a "large-area" threshold require Government Admin confirmation with typed acknowledgment.
- FR-GOV-023 **Audience preview** on a draft: counts of users currently inside (fresh location) and registered-area subscribers — **counts only**, no identities.
- FR-GOV-024 Submit for approval → a different Government Admin approves or returns with comments (SD-1). Approval creates an immutable zone version.
- FR-GOV-025 Zone lifecycle: `draft → pending_approval → approved → (amended: new version) → lifted | expired`. Each zone has `validFrom`, `validUntil` (required), and auto-expires.
- FR-GOV-030 **Alert composer**: select approved zone(s), alert level, bilingual title/body, instructions, expiry; templates; preview exactly what *inside* and *outside* recipients will receive.
- FR-GOV-031 Issue alert (Government Admin only), with confirmation step showing audience counts; **two-step confirm for critical level**.
- FR-GOV-032 Send **all-clear**, **update**, or **correction** referencing the original alert; lift the zone.
- FR-GOV-033 Delivery dashboard: queued/sent/delivered/failed counts per channel; retry failed.
- FR-GOV-040 Staff management (create verifier/admin, disable, reset MFA, role change — all audited).
- FR-GOV-050 Audit log viewer with filters and CSV export (itself audited).
- FR-GOV-060 Analytics: report volume, verification latency, alerts issued, delivery rate; per-district.
- FR-GOV-070 Request police support: send a structured request to police dispatch for a zone/event (creates a police case linked to the hazard event).

### 4.3 Police dashboard

- FR-POL-001 Staff login with MFA (TOTP) required for Police Admin and Dispatcher; Officers SHOULD use MFA (**[DECISION D6]** if field usability prevents it).
- FR-POL-010 **Dispatch queue** per station: new police-type reports and SOS, ordered by priority then age; audible/visual alert for new SOS; real-time updates via Socket.IO.
- FR-POL-011 Automatic **suggested routing** of each report to a station by jurisdiction polygon (`$geoIntersects`), falling back to nearest station (`$geoNear`). Dispatchers may override. The *suggestion* is based on the point only, which is acceptable: it routes work, not alerts (GR-2 does not apply to routing).
- FR-POL-012 Case detail: report, media, live SOS location trail, timeline, notes, assigned officers.
- FR-POL-013 Assign one primary officer and optional supporting officers; view officer availability and last-known location (officers' own location is shared only while on duty).
- FR-POL-014 Priority and category adjustment (audited), merge duplicate cases, link cases, escalate to another station or to Government (disaster-related).
- FR-POL-015 **Escalation timers**: unacknowledged case → re-notify, then notify Police Admin; unacknowledged assignment → notify dispatcher.
- FR-POL-020 Officer actions: acknowledge, en route, on scene, request backup, add note/media, mark resolved with outcome code.
- FR-POL-021 Dispatcher/Admin review and **close**; reopen with reason.
- FR-POL-030 Police Admin: stations CRUD, jurisdiction polygon editor (same editor component as the zone editor but separate collection), units/teams, staff CRUD, duty roster (basic on/off duty).
- FR-POL-040 Citizen feedback: after closure the citizen sees a sanitized outcome message (no officer personal data).
- FR-POL-050 Audit log viewer (police org) and analytics (response time, resolution time, per station).
- FR-POL-060 Police view (read-only) of approved zones and active alerts for situational awareness; receive government support requests.

### 4.4 Cross-cutting backend functions

- FR-SYS-001 Single REST API (`/api/v1`) serving all three clients; role-aware.
- FR-SYS-002 Real-time event delivery via Socket.IO with FCM as the fallback when no socket is connected.
- FR-SYS-003 Media: server issues **signed Cloudinary upload parameters**; clients upload direct to Cloudinary; server validates the resulting asset (type, size, ownership) before attaching to a report.
- FR-SYS-004 Append-only audit log for sensitive actions (full list in SECURITY §6).
- FR-SYS-005 Scheduled jobs: zone/alert expiry, escalation timers, stale-location cleanup, refresh-token cleanup, delivery retries.
- FR-SYS-006 Notification service: composes per-recipient payloads for FCM, applies the inside/outside policy, records per-recipient delivery state.
- FR-SYS-007 Abuse controls: rate limits, report-spam scoring, account suspension, honeypots for obvious automation.
- FR-SYS-008 Idempotency for all client-retried POSTs (report create, SOS, media attach).

---

## 5. Non-functional requirements

### 5.1 Performance and capacity (targets — to be validated by load tests)

| ID | Requirement |
|---|---|
| NFR-PERF-1 | p95 API latency ≤ 500 ms for reads and ≤ 800 ms for writes at nominal load (excluding media upload). |
| NFR-PERF-2 | SOS report visible on the responsible dispatcher's screen ≤ 3 s after server receipt (p95). |
| NFR-PERF-3 | Critical alert fan-out: first push handed to FCM ≤ 10 s after issue; ≥ 95 % of the targeted audience handed to FCM ≤ 2 min for 100 000 recipients. |
| NFR-PERF-4 | Geo queries (zone audience, station routing) use 2dsphere indexes; no collection scans on geo fields. |
| NFR-PERF-5 | Mobile cold start ≤ 3 s on a mid-range Android device; report form usable offline. |

### 5.2 Availability and reliability

| ID | Requirement |
|---|---|
| NFR-REL-1 | Target 99.9 % monthly availability for the API; MongoDB as a replica set (required for transactions and failover). |
| NFR-REL-2 | No single report is lost once the server returns `201`; writes use `w:majority`. |
| NFR-REL-3 | Alert issuance is **at-least-once** with per-recipient de-duplication; the system never silently drops a critical alert (failures surface on the delivery dashboard). |
| NFR-REL-4 | Graceful degradation: if Socket.IO is down, push + polling continue; if Cloudinary is down, reports still submit without media and media is retried. |
| NFR-REL-5 | Background workers are separate from the API process so alert fan-out is not starved by request load. |

### 5.3 Security and privacy

See [SECURITY_AND_RELIABILITY.md](./SECURITY_AND_RELIABILITY.md). Highlights: TLS everywhere; JWT access (short-lived) + rotating refresh; bcrypt; RBAC + row-level scoping; Zod validation on every boundary; Cloudinary signed uploads; audit logging; PII minimization; encryption at rest (managed DB/volume) and field-level protection for phone numbers where feasible.

### 5.4 Usability and accessibility

- NFR-UX-1 Nepali and English UI (i18n from day one), Devanagari-safe fonts and input; Nepali (BS) and Gregorian dates both displayed where relevant.
- NFR-UX-2 SOS reachable in ≤ 2 taps from app open; works with large text, screen readers (TalkBack/VoiceOver), high contrast.
- NFR-UX-3 Dashboards: keyboard-navigable, WCAG 2.1 AA targets, colour is never the only status indicator.
- NFR-UX-4 Plain, calm language; no alarmist wording outside critical alerts.

### 5.5 Compatibility

- Android 8.0+ (API 26); iOS 15+ (final floors confirmed in Chunk 11 against React Native's supported minimums).
- Dashboards: current + previous major versions of Chrome, Edge, Firefox, Safari.
- Low-bandwidth: list payloads paginated and compact; images uploaded after client-side compression; maps use cached tiles where licensing permits.

### 5.6 Maintainability and quality

- NFR-MNT-1 Modular monolith (feature modules with clear boundaries) that can be split later; shared TypeScript types/Zod schemas in a `packages/shared` workspace.
- NFR-MNT-2 Strict TypeScript, ESLint, Prettier; automated tests (unit + integration with in-memory/ephemeral Mongo); CI on every PR.
- NFR-MNT-3 OpenAPI spec generated from Zod schemas; semantic API versioning (`/v1`); mobile app handles forced-upgrade responses.
- NFR-MNT-4 Structured logs with request IDs; metrics and alerting on queue depth, delivery failure rate, error rate.

### 5.7 Legal / compliance

- NFR-LEG-1 Compliance with Nepal's privacy and electronic-transactions law (e.g. the Individual Privacy Act 2018) and any government data-residency rules — **needs review by local legal counsel before launch; this document is not legal advice**.
- NFR-LEG-2 Data retention schedule (reports, media, location pings, audit logs) defined and enforced by TTL/archival jobs.
- NFR-LEG-3 Play Store / App Store policy compliance for emergency, background-location and notification capabilities (see ARCHITECTURE §7.9).

### 5.8 Data and localisation

- Time stored in UTC, displayed in Asia/Kathmandu (UTC+05:45).
- Coordinates stored as GeoJSON `[longitude, latitude]` (WGS 84).
- All user-facing strings and alert templates support `ne` and `en`.

---

## 6. Complete user workflows

### 6.1 Citizen: register → report → track

```mermaid
sequenceDiagram
    autonumber
    actor C as Citizen
    participant App as Mobile app
    participant API as Backend API
    participant CL as Cloudinary
    participant DB as MongoDB
    C->>App: Register (phone + password)
    App->>API: POST /auth/register
    API->>DB: create user (role=citizen only)
    API-->>App: OTP sent / tokens
    C->>App: New report (category, text, location)
    App->>App: Capture GPS + accuracy, queue locally
    App->>API: POST /media/signatures
    API-->>App: signed upload params
    App->>CL: upload image/audio/video
    App->>API: POST /reports (Idempotency-Key, mediaPublicIds)
    API->>CL: verify assets (type/size/folder)
    API->>DB: insert report (point location only)
    API-->>App: 201 {id, status: submitted}
    API-->>App: socket/push: status updates
    C->>App: Opens My Reports, sees timeline
```

### 6.2 Citizen: SOS

```mermaid
flowchart LR
    A[Hold/tap SOS] --> B{Network?}
    B -- yes --> C[POST /sos with GPS + accuracy]
    B -- no --> D[Queue locally + show dial-100 fallback]
    D -->|connectivity returns| C
    C --> E[Server routes to station by jurisdiction]
    E --> F[Dispatcher screen + sound]
    F --> G[Assign officer]
    C --> H[App streams location updates - consented, time-boxed]
```

### 6.3 Citizen: receive alert

```mermaid
flowchart TD
    A[Government Admin issues alert] --> B[Server computes audience from approved zone polygon]
    B --> C{User fresh location inside polygon?}
    C -- yes --> D[Critical high-priority push + in-app takeover]
    C -- no --> E[Ordinary informational notification]
    D --> F[User opens alert: instructions, map, all-clear threading]
    E --> F
```

### 6.4 Government: verify → zone → approve → alert

Detailed in ARCHITECTURE §6 and §7; summary:

1. Verifier opens a report → reviews media/description/point → **verifies** (or rejects/asks info).
2. Verifier creates or joins a **hazard event**, draws a **draft polygon**, previews audience counts, **submits for approval**.
3. A different Government Admin reviews → **approves** (zone version becomes immutable and active) or returns with comments.
4. Government Admin composes an alert against the approved zone, previews inside/outside messages, **confirms** (two-step for critical), **issues**.
5. Delivery dashboard tracks fan-out; later an **all-clear**/update closes the loop and lifts the zone.

### 6.5 Police: triage → assign → resolve

Detailed in ARCHITECTURE §6.2; summary: report arrives at station queue → dispatcher triages/prioritises → assigns officer → officer acknowledges → en route → on scene → resolves with outcome → dispatcher/admin closes → citizen sees sanitized outcome.

### 6.6 Staff account lifecycle

```mermaid
sequenceDiagram
    actor Op as Operator (host access)
    actor GA as Government Admin
    participant API
    participant DB
    Op->>API: CLI `create-root-admin` (not an HTTP route)
    API->>DB: root Gov Admin with mustChangePassword + MFA enrolment pending
    GA->>API: POST /gov/staff {role: verifier}
    API->>DB: user (temp password hash), audit log
    API-->>GA: one-time invitation link/temporary password
    Note over API,DB: First login forces password change + TOTP enrolment
```

### 6.7 Failure-oriented workflows

Offline report, GPS loss, duplicate submission, FCM failure and wrongly issued alert flows are specified in [SECURITY_AND_RELIABILITY.md §4–5](./SECURITY_AND_RELIABILITY.md).
