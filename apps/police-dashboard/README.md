# SafeAlert Police Authority Dashboard

React 19 + TypeScript + Vite + Tailwind CSS 4 + TanStack Query + Leaflet. It talks only to the SafeAlert backend (`apps/backend`); there is no mock data in the app.

```bash
npm run dev -w @safealert/police-dashboard        # http://localhost:5174, proxies /api → localhost:4000
npm run test -w @safealert/police-dashboard       # unit + UI + end-to-end against the real backend
npm run build -w @safealert/police-dashboard      # typecheck + production build
```

The end-to-end tests start the real backend application on an in-memory MongoDB (a local `mongod` binary is needed, as for the backend's own tests).

## Who sees what

Only police staff can use the dashboard: a government account is signed straight out again. What each role sees comes from the server's permission list (`GET /me`). The API enforces every rule itself, including station scope and the "officers see only their own cases" rule.

| Role           | Pages                                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------------------ |
| Police Admin   | Dashboard, Cases, Officers (availability + assignment history), Staff accounts, Audit log               |
| Dispatcher     | Dashboard, Cases, Officers                                                                             |
| Police Officer | My assignments (duty, location sharing, cases), plus the case page of each case they are assigned to   |

## Case workflow

```
Pending → Under verification → Verified → Assigned → In progress → Completed
new       under_verification   triaged    assigned     en_route      resolved → closed
                                          acknowledged on_scene      (officer)  (dispatcher sign-off)
```

- **Verify before assigning.** The API refuses to assign an unverified case (`VERIFY_FIRST`). SOS calls are the exception: they can be dispatched straight from Pending.
- **Reject** is possible until assignment. It needs a reason of at least 5 characters, and the reporter is shown that reason.
- The **primary officer** acknowledges, reports *en route* / *on scene*, and resolves with an outcome and a written summary of at least 10 characters. A dispatcher then reviews that **resolution summary** and marks the case **completed**.
- **Investigation notes** are internal by default. Dispatchers and admins can also write a note that the reporter sees.
- Every assignment and status change is written to the case history and to the **audit log**: verification start, verify, reject, assign, reassign, acknowledge, decline, en route / on scene, resolve, complete, tracking views, reporter reveals.

## Officer location: the operating policy

| Rule                                                                                                                                                                           | Where enforced                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| An officer's position exists only while they are on duty. Going off duty erases it.                                                                                          | API (`PUT /police/me/duty`)      |
| The officer shares by choice: an explicit switch plus a consent statement, then the browser's own permission prompt. It can be stopped at any time, and a "Sharing location" marker stays visible. | Dashboard                        |
| Only the latest position is stored. There is no route history.                                                                                                              | API (model)                      |
| Dispatchers and admins see on-duty positions of officers **at their own stations** only, to choose a responder.                                                               | API (`GET /police/officers`)     |
| Live tracking of a case (`GET /police/cases/:id/tracking`) shows **only officers actively assigned to that case**, only while it is Assigned or In progress. Responses are `no-store`. | API                              |
| Each viewer's tracking access is audited (once per viewer, per case, per 15 minutes).                                                                                       | API                              |
| A position older than 5 minutes is flagged as out of date and never presented as current.                                                                                   | API + dashboard                  |

Positions are polled: the tracking panel every 10 s, and the officer's device sends every 15 s while moving and once a minute when still. The backend has no realtime channel (Socket.IO) yet.

## Distance, route and ETA

The **distance** is straight-line (great-circle) distance between the officer's last position and the reported point. Without a routing service, the **ETA** is an estimate (straight-line × 1.35 road factor at 30 km/h) and is always shown with "≈" and the words *estimated road*. Set `VITE_ROUTING_URL` to a **self-hosted** OSRM server to get real road routes and travel times. If that server fails, the dashboard falls back to the estimate. Never point it at a public demo server: these positions are sensitive.

## Configuration

See `.env.example`: `VITE_API_URL`, `VITE_MAP_TILE_URL` / `VITE_MAP_ATTRIBUTION` (OpenStreetMap's public tiles are for development only), and `VITE_ROUTING_URL`.

## Security notes

- The access token is kept in memory only. The session is restored from an HttpOnly refresh cookie, and nothing is put in `localStorage`. Location-sharing consent is kept in `sessionStorage` for the tab, tied to the officer's user id.
- Reporter identity is a pseudonym. Revealing contact details needs a written reason and an explicit acknowledgement, is audited, and the reporter is told.
- Temporary passwords for new or reset staff accounts are shown once, and the user must change them at first sign-in.
