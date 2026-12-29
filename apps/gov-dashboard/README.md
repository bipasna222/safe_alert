# SafeAlert — Government Administration Dashboard

React 19 + TypeScript + Tailwind CSS 4, TanStack Query, React Router 7, Leaflet. It talks only to the
SafeAlert API (`apps/backend`); every rule shown in the UI is also enforced by the server.

## Run it

```bash
# 1. backend running on :4000 with at least one government admin (see the root README, steps 1–6,
#    and "Provisioning the rest of the staff" for a second admin and verifiers)
npm run dev:backend

# 2. the dashboard on http://localhost:5173 (`/api` is proxied to :4000, so the refresh cookie just works)
npm run dev --workspace @safealert/gov-dashboard
```

Production: `npm run build --workspace @safealert/gov-dashboard` and serve `dist/` on the **same
domain** as the API (or set `VITE_API_URL`, see `.env.example`). Choose a map tile provider before
launch (`VITE_MAP_TILE_URL`): the OpenStreetMap default is for development only.

## What it does

| Area | Page | Who |
| --- | --- | --- |
| Sign-in, first-login password change, session restore after reload | `/login` | government staff only (police roles are refused) |
| Statistics: total / pending / verified / rejected / resolved, reports per day, zones, alerts | `/` | all government roles |
| Report queue with filters; detail with photo/video/audio evidence, timeline, point on the map | `/reports`, `/reports/:id` | all |
| Start review, verify (internal note), reject (reason to reporter), ask for info, duplicate, resolve | report detail | `disaster_report:verify` |
| Reveal the reporter's contact (reason + acknowledgement, audited) | report detail | Government Admin |
| Map of report points and zone polygons, with filters and layer toggles | `/map` | all |
| Draw / edit affected areas as polygons (multi-polygon, drag, undo, validation, area) | `/zones/new`, `/zones/:id` | `zone:draft` |
| Submit for approval (validity window) → approve & publish or return with a comment | zone detail | approve: Government Admin, **not** the drafter |
| Amend an approved zone (new version, old one stays live), lift a zone | zone detail | Government Admin |
| Issue alert for an approved zone; update; cancel (all-clear / correction) | `/alerts?new=1`, `/alerts/:id` | `alert:issue` |
| Notification history: every alert, update and cancellation with audience and read counts | `/alerts`, `/alerts/:id` | `alert:read` |
| Audit log with action / outcome / date filters | `/audit` | Government Admin |

### Geographical rules

- A report's GPS coordinate is shown only as a **point**, labelled as such. Verifying a report
  never creates or changes a zone.
- An affected area exists only because an official **drew** it point by point. Report points
  appear on the drawing map for reference and are never converted into geometry.
- A zone must be approved by a **different** Government Admin before it is public. Only
  approved, currently valid zones are offered as alert targets; the API refuses anything else.
- A zone with active alerts cannot be lifted until they are cancelled.

### Sensitive actions

Every state-changing action goes through `ConfirmDialog`: it states the consequence, asks for a
reason where the server records one, requires an explicit tick for the irreversible ones (approve,
reveal contact, critical alert), shows the server's refusal inline, and blocks double submission.

**Alert updates send the complete message.** The API builds each update from the *original*
alert plus the fields sent. Sending only the changed fields would quietly undo earlier updates,
so the dashboard always sends the full current headline, message and instructions. Instructions
cannot be removed by an update, only replaced.

## Tests

```bash
npm test --workspace @safealert/gov-dashboard        # all
npx vitest run --project ui                           # in apps/gov-dashboard: unit + UI (jsdom, mocked API)
npx vitest run --project e2e                          # dashboard API client against the REAL backend
```

- `tests/unit`: polygon validation and the editor state machine; alert content rules.
- `tests/ui`: the real app routes with a fake API. Covers sign-in (police refused, forced
  password change), statistics, permission-based navigation, verify/reject dialogs, four-eyes
  approval, lift-with-active-alerts warning, critical-alert double confirmation, cancel, audit
  filters.
- `tests/e2e`: starts the backend app on an in-memory MongoDB (a local `mongod` is used if
  present) and runs the full workflow through `src/api/endpoints.ts`: reports → verify/reject →
  draw zone → submit → approve (four-eyes) → critical alert (confirmation) → two updates →
  cancel → lift → audit log. It also covers cookie-based session restore and the audited
  contact reveal.
