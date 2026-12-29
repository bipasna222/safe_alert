# SafeAlert citizen app (React Native)

The citizen mobile app for SafeAlert: report disasters and police incidents, follow each report
to resolution, and receive safety alerts. React Native + TypeScript on Expo SDK 58 (development
builds, not Expo Go). It talks to the real backend in `apps/backend`; there is no mock data in
the app.

## Run it

```bash
npm install                                   # from the repo root (npm workspaces)
cp apps/mobile/.env.example apps/mobile/.env  # then edit
npm run android -w @safealert/mobile          # or: ios. Builds a dev client, then starts Metro
```

`react-native-maps`, Firebase and `expo-dev-client` include native code, so the first run needs
Android Studio or Xcode (`expo run:*` generates `android/` and `ios/` from `app.config.ts`;
both folders are gitignored and never edited by hand).

| Variable | Purpose |
| --- | --- |
| `EXPO_PUBLIC_API_URL` | Backend base URL including `/api/v1`. Android emulator: `http://10.0.2.2:4000/api/v1`; a real phone: your computer's LAN IP. |
| `EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME`, `EXPO_PUBLIC_CLOUDINARY_UPLOAD_PRESET`, `EXPO_PUBLIC_CLOUDINARY_FOLDER` | Evidence uploads (see below). Without them the app still works and says that evidence upload is not set up. |
| `GOOGLE_MAPS_API_KEY` | Google Maps on Android (iOS uses Apple Maps). |
| `GOOGLE_SERVICES_JSON`, `GOOGLE_SERVICES_PLIST` | Paths to the Firebase config files (default `./google-services.json`, `./GoogleService-Info.plist`). Never committed. |
| `APP_ENV` | `production` turns off cleartext HTTP and local-network access. |

### Firebase Cloud Messaging

Put both Firebase files (one Firebase project) next to `app.config.ts`, or point the variables at
them. If either is missing, the Firebase plugins are skipped: the app builds and runs, push
reports itself as "not configured", and the in-app Alerts list keeps working (it is the source of
truth). After sign-in the app asks for notification permission once and registers the device with
`PUT /me/devices`, including permission state, so officials see honest alert coverage.

### Cloudinary

Uploads go straight from the phone to Cloudinary with an **unsigned upload preset**, because the
backend has no signing endpoint yet. Restrict that preset in Cloudinary: a fixed folder, allowed
formats (jpg, png, heic, mp4, mov, m4a, aac), a maximum file size, and no overwrite. Audio is
uploaded as a Cloudinary `video` resource. The app limits files to 15 MB (image), 100 MB / 2 min
(video), 25 MB / 5 min (audio), and at most 10 per report. The backend only accepts
`https://res.cloudinary.com/` URLs.

## Checks

```bash
npm run typecheck -w @safealert/mobile
npm test -w @safealert/mobile                 # unit + screen workflow tests (Jest)
npm run test:contract -w @safealert/mobile    # app API client ↔ real backend + MongoDB
npx eslint apps/mobile                        # from the repo root
node apps/mobile/scripts/generate-assets.mjs  # regenerates icon/splash/notification PNGs
```

- **Unit tests** cover token refresh (single flight, rotated tokens, revoked sessions, a sign-out
  during a refresh), retries and timeouts, error messages, the report draft, history merging,
  push payload parsing, validation, WCAG contrast of both colour themes, and Nepali placeholders.
- **Workflow tests** (`src/workflows/`) render the whole app with only `fetch` and native modules
  faked: onboarding, sign in/up, revoked session, sign out (online and offline), disaster and
  police reports (GPS position, pin moved on the map, location blocked, network failure and safe
  retry, no police station), history (empty, error and retry, merged), report detail, cancel,
  answering an information request, notifications, the emergency warning, danger zones, safety
  information, profile edit, change password and switching language.
- **The contract test** (`contract/backend.contract.ts`) runs the app's own API client against
  `createApplication` from the backend on an in-memory MongoDB. It checks that the backend
  accepts what the app sends, that the app's runtime schemas parse what the backend returns, and
  that a citizen's report responses carry no name, phone or pseudonym. It uses `mongod` from
  PATH if there is one.

## How the requirements are met

- **Reporter position vs incident location.** The draft keeps two separate values
  (`src/features/reports/draft.ts`). The phone's GPS fix is shown as "your current position" (blue
  dot) and is never sent by itself. The incident location (red pin) starts empty and is set only
  by an explicit choice: "It happened here", which copies the fix with source `gps` or `network`
  and its accuracy, or a pin placed on the map, sent as `manual` with no accuracy. The app shows
  the distance between them and warns when it is large or outside Nepal.
- **Manual correction.** A full-screen map with a fixed centre pin, plus buttons that move the pin
  15 m in each direction, so it is usable without precise dragging and with a screen reader.
- **Privacy.** Officials see a pseudonym, which is shown to the person on the review screen and
  in Profile. Danger-zone lookups are sent without the access token, so a position is never
  linked to an account. Tokens and the cached profile live in the device keychain or keystore
  (`expo-secure-store`, this device only). Location is requested only while the app is in use.
- **Denied permissions and network failures.** Every location state has its own message and path
  forward (not asked, denied, blocked → Settings, GPS off, timeout, approximate only), and
  reporting always works through the map. Network failures are retried only when that is safe,
  and the report submission carries an `Idempotency-Key`, so retrying never creates a duplicate.
  An offline banner appears at the top of the app's screens.
- **Loading, empty and error states** on every list and detail screen, each error with a retry.
- **Accessibility.** 48 dp touch targets, screen-reader labels and roles, text scaling up to 2×,
  colour contrast tested in code, and meaning never carried by colour alone.

## Decisions and known gaps

- **Robbery** has no backend category; it is sent as `assault` and shown as "Robbery or assault".
  "Other natural disasters" → `other`, "Road accident" → `traffic_accident`,
  "Other emergencies" → `other`.
- **The backend does not send push notifications yet** (in-app inbox only). The app's push
  handling follows the payload design in `docs/ARCHITECTURE.md` §7.6 and is unit tested, but
  delivery has not been exercised end to end.
- **No Android "critical alerts" notification channel** (a high-importance channel that bypasses
  Do Not Disturb). That needs a channel library or native code and should be designed with the
  alert sender.
- **FCM token APIs are deprecated** in React Native Firebase 27 in favour of Installation-ID
  registration. They still work; move over when the backend does.
- **No offline outbox.** A report written offline cannot be sent until the connection returns.
  The draft stays on screen and retrying is safe.
- **Emergency numbers** (police 100, fire 101, ambulance 102) and the safety guidance should be
  confirmed by the relevant authority before launch (`src/config/emergency.ts`,
  `src/i18n/en.ts`).
- **The Nepali translation is a first draft** and needs review by a native speaker.
- **React 19.3.1, not Expo's 19.3.0.** This matches the other web apps in the monorepo, because a
  second React copy breaks hooks. It is listed in `expo.install.exclude`.
- **Not yet run on a phone or simulator.** It has been verified by type check, lint, Jest, the
  backend contract test and `expo prebuild` (Android and iOS native projects generate without
  warnings). A device pass is still needed for maps, camera and microphone, push delivery, and
  the real keychain.
