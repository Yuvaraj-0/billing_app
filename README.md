# Bill Store

Flutter Android and web use the same Express API and MongoDB database. Both clients default to `https://billing-app-scbj.onrender.com`. Override the API URL at build time with `--dart-define=API_BASE_URL=...`. Android stores its refresh token in secure storage. Web keeps tokens in memory and asks for sign-in after a full reload. Both clients load shared data after sign-in, save changes directly to the API, and refresh on navigation, on app resume, and every 30 seconds while active. Android settings also offer a manual refresh.

## Run locally

The API and migration load `MONGODB_URI` from the private `backend/.env` file. Set `MONGODB_DB` and `JWT_SECRET` there or in the server environment. Environment variables take precedence.

To test with a local MongoDB database, use Node 22 or newer. From the repository root:

```sh
npm --prefix backend ci
MONGODB_URI=mongodb://127.0.0.1:27017 MONGODB_DB=bill_store_dev JWT_SECRET="$(openssl rand -hex 32)" npm --prefix backend start
flutter run -d web-server --web-port 8080 --dart-define=API_BASE_URL=http://localhost:3000
```

For an Android emulator, use `http://10.0.2.2:3000` and the debug manifest. Use an HTTPS API URL for release builds and physical-device tests.

## Deploy

Create a [Render Express web service](https://render.com/docs/deploy-node-express-app) rooted at `backend`. Set the build command to `npm ci`, the start command to `npm start`, and the health check path to `/health`. Configure these variables on the service:

| Variable | Value |
| --- | --- |
| `MONGODB_URI` | Atlas connection string for a backend-only database account |
| `MONGODB_DB` | Target database, for example `bill_store` |
| `JWT_SECRET` | Random signing secret of at least 32 characters |
| `WEB_ORIGINS` | Exact Netlify origin and any other approved origins, comma-separated |
| `SMTP_URL` | SMTP connection URL for password reset mail |
| `RESET_FROM` | Verified sender email address |
| `NODE_ENV` | `production` |
| `TRUST_PROXY` | Number of trusted proxy hops. Use `1` for a single terminating proxy and verify the health check and rate limiting after deployment. |

Rotate the Atlas database credential embedded in legacy app builds. In Atlas Network Access, allow the [backend service's outbound IP ranges](https://render.com/docs/outbound-ip-addresses). Use `0.0.0.0/0` only as a temporary test setting and remove it afterward. Keep database and signing secrets in server-side environment variables.

Build the Flutter web app and publish `build/web` to Netlify. Build the APK with the same HTTPS API URL. The Android application ID is retained. This checkout uses debug signing for its release variant. Configure the original production signing key before building an in-place production update or a legacy exporter for a production installation.

```sh
flutter build web --dart-define=API_BASE_URL=https://billing-app-scbj.onrender.com
flutter build apk --dart-define=API_BASE_URL=https://billing-app-scbj.onrender.com
cp build/app/outputs/flutter-apk/app-release.apk build/app/outputs/flutter-apk/BillStore.apk
```

Profile logos use a public HTTPS image URL. The image host must allow cross-origin fetches for web PDF generation.

## Prepare and run the migration

**Take an Atlas snapshot or a `mongodump` backup before migrating.** Freeze writes on the old app and web build during the final export and migration. Do this before starting the new API on the target because the migration requires a fresh database.

Legacy Atlas source `mk_studio` contains `users`, `bills` and `settings`. For browser-only data, build the temporary export entry point with `flutter build web --target tool/export_legacy.dart` and open it on the **same origin and browser profile** that holds the old IndexedDB data. Serve it at a separate path on that origin. If its service worker serves the old app, unregister that worker while retaining IndexedDB. Export from every browser profile with local-only data. For Android-only data build `tool/export_legacy.dart` using the original application ID and production signing key and install it in place without clearing app data. Keep JSON exports private because they contain customer data and legacy password hashes.

Supply source descriptors through `MIGRATION_SOURCES`. Atlas and JSON sources can be combined. Additional Atlas sources can set `uriEnv` to the name of an environment variable containing a different URI and can map collection names with `collections`, for example `{"users":"appusers"}`. Local records without a provable user ID are counted as orphans and stay in the sources for manual review. Device-local logos need a new HTTPS URL.

```sh
export MONGODB_DB=bill_store
export MIGRATION_SOURCES='[{"side":"app","db":"mk_studio"},{"side":"web","file":"/private/path/bill-store-legacy.json"}]'
npm --prefix backend run migrate
MIGRATION_CONFIRM=bill_store npm --prefix backend run migrate -- --apply
```

Set `MONGODB_URI` privately in the migration environment. Review dry-run counts for duplicate users, credential conflicts, unsupported hashes, ambiguous ownership, deduplicated records, and orphans before applying. The script writes exclusively to a separate empty database and refuses a populated target. If a write fails partway, keep that target offline and retry with a fresh database. Ties without timestamps follow source order. Put the preferred source first. The migration uses the latest recorded password use or password change when available, then the latest account timestamp. Older builds did not record password use. Supported legacy SHA-256 hashes upgrade to bcrypt on successful sign-in. Users with an unknown password or unsupported hash can request a reset code.

## Cutover verification

1. Sign up on Android and sign in on web using the same credentials.
2. Edit the company name on web. Navigate or resume the Android app and check the dashboard, bill and PDF.
3. Create a bill on one client and open History on the other. Repeat in the other direction.
4. Sign in with representative migrated Atlas and browser-only accounts and verify their records.
5. Try Forgot password and verify the reset code expires and old sessions stop working.

The old branded artwork remains in `web/favicon.png`, `web/icons/` and the Android `res/mipmap-*/ic_launcher.png` files. Android's launch theme can also show the launcher icon on newer Android versions. `MK_Star.apk` is the legacy APK.
