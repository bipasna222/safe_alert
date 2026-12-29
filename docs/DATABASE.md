# SafeAlert — Database design (as implemented in Chunks 1–2)

Source of truth is the code in `apps/backend/src/modules/*/**.model.ts`. This document explains the relationships and *why* the schemas look the way they do. It refines the data model sketched in [ARCHITECTURE.md §3](./ARCHITECTURE.md); deviations are listed in §4.

## 1. Relationships

```mermaid
erDiagram
    USER ||--o| GOVERNMENT_AUTHORITY : "profile (government roles)"
    USER ||--o| POLICE_OFFICER : "profile (police roles)"
    USER ||--o{ DEVICE_TOKEN : "registers"
    USER ||--o{ NOTIFICATION : "receives"
    USER ||--o{ DISASTER_REPORT : "reports (citizen)"
    USER ||--o{ POLICE_CASE : "reports (citizen)"
    POLICE_STATION ||--o{ POLICE_OFFICER : "stationIds[]"
    POLICE_STATION ||--o{ POLICE_CASE : "owns"
    POLICE_CASE ||--o{ ASSIGNMENT : "has history of"
    USER ||--o{ ASSIGNMENT : "officer"
    POLICE_CASE ||--o{ CASE_UPDATE : "timeline"
    DISASTER_REPORT ||--o{ CASE_UPDATE : "timeline"
    AFFECTED_AREA }o--o{ DISASTER_REPORT : "evidenceReports[] (context only)"
    AFFECTED_AREA ||--o{ AFFECTED_AREA : "versions (lineage / supersedes)"
    AFFECTED_AREA ||--o{ NOTIFICATION : "alerts reference"
    AFFECTED_AREA ||--o{ POLICE_CASE : "sourceAffectedArea"
    DEVICE_TOKEN ||--o{ NOTIFICATION : "delivered via"
    USER ||--o{ AUDIT_LOG : "actor"
```

Reference direction rule: the *dependent* document holds the reference (`PoliceCase.station`, `Assignment.case`). There is exactly one place reports point to areas — never the other way round (`DisasterReport` has no area field).

## 2. Collections

| Collection | Purpose | Notable constraints |
|---|---|---|
| `users` | Every account; role decides everything | `orgType` derived from `role`; unique `phone`/`email`/`pseudonym` (partial indexes); `passwordHash` must be bcrypt-shaped and is `select:false` |
| `governmentauthorities` | Government staff profile | one per user; user must be `government` org; unique `employeeId` |
| `policestations` | Routing targets | unique `code`; 2dsphere on `location` and `jurisdiction` |
| `policeofficers` | Police staff profile + duty/location | one per user; user must hold a police role; unique `badgeNumber`; location cleared when off duty |
| `disasterreports` | Citizen disaster reports | point only; state machine; unique `(reporter, idempotencyKey)` |
| `policecases` | Dispatch work items | unique atomic `caseNumber`; state machine; optimistic concurrency |
| `assignments` | Officer ↔ case, with history | ≤ 1 active primary per case; an officer once per case while active |
| `caseupdates` | Append-only timelines for cases and reports | refPath to either subject; append-only |
| `affectedareas` | Official hazard polygons (the only alert geometry) | four-eyes; frozen when approved; one approved version per lineage |
| `devicetokens` | FCM tokens + device capabilities | globally unique `fcmToken`; unique `(user, installationId)` |
| `notifications` | Inbox + delivery records | `dedupeKey` unique; critical priority only for `inside_zone`; optional TTL |
| `auditlogs` | Who did what | append-only; `domain.verb` action format |
| `counters` | Atomic sequences (case numbers) | `_id` is the counter name |
| `sessions` | One per login: refresh-token family (Chunk 2) | refresh token stored only as SHA-256 hash; `previousTokenHash` enables reuse detection; TTL on `expiresAt`; `revokedAt` makes logout/disable immediate |
| `passwordresets` | One-time password-reset codes (Chunk 2) | only an HMAC of the code is stored (`select:false`); `attempts` capped; TTL on `expiresAt` |

## 3. Important schema decisions

**D-1 Partial unique indexes instead of `sparse`.** `phone`, `email`, `pseudonym`, `idempotencyKey`, `dedupeKey` and `employeeId` use `unique` + `partialFilterExpression: { field: { $type: 'string' } }`. A `sparse` index still treats an explicit `null` as a value, so two users with `phone: null` would collide. Partial indexes only constrain real strings.

**D-2 Duplicate handling is layered.** (1) Normalise before comparing: phone → E.164 (`984-123-4567` and `+977 9841234567` are the same key), email lower-cased, badge/station code upper-cased. (2) Unique indexes make the database the arbiter, so races between two requests cannot both succeed. (3) The error handler turns code `11000` into `409 DUPLICATE_RESOURCE`, listing the colliding *field names* but never the *values* (they could be someone else's phone number). (4) Idempotency keys make client retries return/identify the original instead of failing noisily.

**D-3 Roles are strings with a server-derived organisation.** `orgType` is recomputed from `role` on every validation, so it can never disagree with the role or be set by a client. Who may create which staff role lives in one table (`modules/users/roles.ts`) and follows the SRS separation-of-duties rules; no rule allows creating a citizen or the first government admin (that is a CLI bootstrap, later chunk).

**D-4 Profiles are separate from `users`.** Government and police specifics (authority, district scope, badge, stations, duty status, location) live in profile collections. The identity collection stays uniform and small for authentication; sensitive duty location data is isolated and can have stricter retention. Both profile models verify at save time that the linked user belongs to the right organisation, so a citizen can never carry a police profile regardless of the calling code path.

**D-5 Points and polygons are different types — on purpose.** Reports/cases/officers/stations carry GeoJSON `Point`s. Only `AffectedArea.geometry` (and a station's routing `jurisdiction`) are polygons. This is the structural enforcement of SRS GR-1…GR-4: there is no field through which a report point can become an area, and alert code reads areas only. Reports can be attached to an area as `evidenceReports` purely so approvers can see why it was drawn.

**D-6 GeoJSON is validated, not trusted.** Points must be finite `[lng, lat]`, in range and inside a generous Nepal box (catches swapped coordinates and "null island"). Polygons must have closed rings with ≥ 4 positions, no repeated vertices, non-zero area, no self-intersection or crossing rings, holes inside their exterior, ≤ 2000 vertices. Winding is normalised to RFC 7946 and the geodesic area is computed server-side (client values are overwritten). MongoDB's own 2dsphere validation is a second line of defence. Limitation: a whole polygon nested inside another polygon of a MultiPolygon is not detected by our check (MongoDB rejects the invalid cases on insert).

**D-7 Geo indexes.** `2dsphere` on `DisasterReport.incidentLocation`, `PoliceCase.incidentLocation`, `PoliceStation.location` + `.jurisdiction`, `PoliceOfficer.lastLocation`, `AffectedArea.geometry`, `CaseUpdate.location`. Verified present on a real MongoDB (see test report). The 2dsphere v2 index skips documents lacking the field, so optional locations cost nothing. Note that Mongoose's global `sanitizeFilter` rewrites `$geoIntersects`/`$near` objects into `$eq` — server-built geo operators must be wrapped with `mongoose.trusted()`; user input never is.

**D-8 State machines live in the data layer.** Report, case, assignment and area statuses have explicit transition tables (taken from the workflow diagrams). A plugin captures the loaded status and rejects illegal jumps on `save()` with `409 INVALID_TRANSITION`, whichever service saves. Caveat documented in code: bulk updates (`updateOne`, `findOneAndUpdate`) bypass document hooks, so services must change status through documents or conditional updates.

**D-9 Concurrency.** `PoliceCase`, `DisasterReport` and `AffectedArea` use Mongoose `optimisticConcurrency`: a save is conditional on the document version, so two dispatchers editing the same case produce a `VersionError` → `409 CONFLICT_STATE` instead of a silent overwrite. Double assignment is prevented by database constraints instead (D-10).

**D-10 Assignments as rows with partial unique indexes.** `isActive` is derived from `status`; unique `(case, role)` where `role = primary ∧ isActive` allows at most one active primary officer; unique `(case, officer)` where `isActive` forbids assigning the same officer twice. Reassignment marks the old row `reassigned` (history kept) and frees the slot atomically with the constraint, not with application logic.

**D-11 Four-eyes, immutability and one live version for areas.** `approvedBy ≠ draftedBy` is validated in the model; geometry is editable only in `draft`; after approval, validity window/type/severity are frozen (an amendment is a new version in the same `lineage`); a partial unique index (`lineage` where `status = approved`) guarantees one live version per lineage — which also forces the correct order (supersede the old version, then approve the new one). The validity window is mandatory from submission on; returning to draft requires a comment; lifting requires a reason.

**D-12 Notifications encode the alert-audience rule.** An alert-type notification must record `inside_zone` or `outside_zone` and reference its area; `critical` priority is rejected unless the audience is `inside_zone` (SRS §7.2). `dedupeKey` (unique) makes fan-out retries idempotent. Push text is short by design — lock screens are public.

**D-13 Device tokens store capabilities.** Notification permission, critical-alert permission, location mode and battery optimisation are persisted so the alert planner can choose the strongest payload a device can honour and report coverage honestly (SRS §7.9). `fcmToken` is globally unique; a phone moving between accounts is handled by re-pointing the existing row (service logic, later chunk).

**D-14 Append-only collections.** `auditlogs` and `caseupdates` reject updates/deletes made through Mongoose (query and document middleware). This is a *safety net*; the real control is a database user with insert/find only on those collections (deployment chunk). Audit entries hold ids and short sentences — never phone numbers, e-mail addresses, locations or report text.

**D-15 Privacy defaults.** `passwordHash`, MFA secret and recovery-code hashes are `select:false`; JSON output renames `_id`→`id` and drops `__v`; citizens are shown to staff as a stable `pseudonym`; media must be HTTPS Cloudinary URLs; the public zones projection is an allow-list (no staff ids, evidence or comments).

**D-16 Timestamps and versioning.** `timestamps: true` everywhere (append-only collections keep only `createdAt`). Dates are stored as UTC `Date`s. Human case numbers (`PC-<year>-<6 digits>`) come from an atomic counter, and are `immutable`.

**D-17 Keyset pagination.** Lists use cursors over `(sortField, _id)` rather than page numbers: stable while new records arrive, constant cost on deep pages, and no skipped/duplicated rows (verified with tied sort values). Sort fields are allow-listed per resource, must be required fields, and a cursor is only valid for the exact sort it was issued for. `withTotal=true` opts into an extra count query.

## 4. Deviations from ARCHITECTURE.md §3 (please confirm)

| Architecture doc | Implemented | Reason |
|---|---|---|
| One `Report` collection with `kind` police/disaster | `DisasterReport` + `PoliceCase` (citizen submission embedded in the case) | Matches the requested model list; a police report's only purpose is to become a case, so a separate document would add a join and a consistency problem. "My reports" queries both collections. |
| `Media` collection | Embedded `media[]` (max 10) on reports, cases and timeline entries | Media never exists without its parent; avoids a join. Cloudinary remains the file store. |
| `TimelineEvent` | `CaseUpdate` with `refPath` to case or report | Same idea, requested name. |
| `UserLocation` (last-known user position for alert targeting) | **Not implemented yet** | Belongs with the alerts chunk; needs the consent and retention design first. |
| `Alert` / `AlertDelivery` | Not implemented; `Notification` + `AffectedArea` reference stand in | Alert issuance is a later chunk; the notification rules above already enforce inside/outside semantics. |
| `Session` (refresh tokens) | Not implemented | Auth chunk. |
| `Category` config | Fixed enums in code | Simpler for now; moves to config collection if admins need to edit categories. |
| Hash-chained audit log | Plain append-only | Chaining needs a serialisation strategy; listed as unfinished. |
| Police Admin creating Police Admins | Government Admin (or CLI) creates Police Admins (decision D6) | Follows the recommended D6; SRS matrix text said Police Admin — please confirm. |

## 5. Changes made in Chunk 2

| Change | Why |
|---|---|
| New `Session` collection | Stateless JWTs alone cannot be revoked. A session row per login lets logout, logout-all, password change, account disable and stolen-refresh-token detection take effect immediately: every authenticated request re-checks the session and the user (role and status come from the database, never from the token). |
| New `PasswordReset` collection | Reset codes are short-lived, single-use, attempt-capped and stored as an HMAC bound to the user, so a database leak does not yield usable codes. |
| `PoliceCase.priorityRank` (0 = critical … 3 = low) with indexes `(station, status, priorityRank, createdAt)` and `(station, priorityRank, _id)` | Sorting by the `priority` string orders `critical, high, low, medium` alphabetically; the dispatch queue needs urgency order. The rank is derived from `priority` on every save. |
| Case state machine: `acknowledged`, `en_route`, `on_scene` may return to `assigned` | A dispatcher must be able to reassign a case whose officer cannot continue; the new officer must acknowledge afresh. |
| `PoliceOfficer.staffRole` (copy of the user's police role, set by the model) | Lets "officers at station X" be queried and paginated without a join. |
| Police case timeline entry types: initial "received" entries use `system`, not `status_change` | `status_change` requires `fromStatus` and `toStatus`; a new report has no previous status. (Found by a test: the entry was being silently dropped.) |

### Access rules that live in the data layer's neighbours

- **Officer access to a case** = holding an assignment in status `assigned`, `acknowledged` or `completed`. Declining, being reassigned away, or a cancelled assignment ends access (reads, notes and reveal-reporter all return 404).
- **Status-changing actions must change the status.** Assigning a document the value it already has is a silent no-op in Mongoose, so each action first asserts `ALREADY_IN_STATE` (409). Without it a repeated action overwrote who did it, wrote a second audit entry and notified the citizen twice.
- **Staff payloads never contain the citizen's user id.** List/detail queries project `reporter` and `idempotencyKey` out; staff see `reporterPseudonym`. Timeline entries by a citizen show only `{ role: "citizen" }`, never an id.

### Deviations from the SRS / architecture introduced in Chunk 2 (please confirm)

| Item | Implemented | Reason |
|---|---|---|
| Who may create Police Admins | Government Admin (decision D6), not Police Admin | Follows the recommended D6; the SRS matrix text said Police Admin. |
| `station:manage` | Government Admin **and** Police Admin may create stations | Otherwise the root admin cannot seed the first stations the first police admin must belong to. Police Admins may update only their own stations. |
| Refresh token transport | JSON body for every client | Dashboards do not exist yet; cookie + CSRF (D8) will be decided with them. |
| Request-body strictness | Unknown fields are `400`, not silently stripped | Makes privilege-injection attempts loud and testable. |
| Phone verification at registration, MFA for staff | Not implemented | Need an SMS provider (D2) and a TOTP chunk; listed as unfinished. |
| Forwarding a report to police | Not implemented | The `forwarded` status exists but needs a defined hand-over (which station, which source type). |
