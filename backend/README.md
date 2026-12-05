# Ganitha API

Use the repository's local launcher for an isolated development database and demo accounts. For an existing MongoDB deployment, copy `.env.example` to ignored `.env`, set the database URI/name, a randomly generated JWT secret of at least 32 characters, and the client origins. Run `npm ci`, then `npm start`. Node.js 22 or newer is required. `npm run dev` uses Node's built-in watch mode.

Startup waits for MongoDB and exits unsuccessfully if configuration, database access or the listen port is unavailable. `/api/health` returns 200 when the database is connected and 503 otherwise. An application import never starts a server or database connection. `createApp()` in `src/app.js` supports isolated HTTP tests; `startServer()` in `src/index.js` performs startup. MongoDB auto-index creation is disabled: create the schema indexes explicitly on a new database before serving real traffic; the isolated local launcher owns its development indexes. Do not automatically rebuild production indexes.

`npm run check` runs JavaScript/module-import checks and automated tests. These tests use local HTTP servers, mocked models and mocked providers; they send no SMS/email and do not alter remote databases. They cover configuration, readiness, development CORS, static game MIME types, protected content writes, signin session sanitization, OTP/reset proof handling, session invalidation and SMS failures.

With the isolated local launcher running, `node scripts/auth-local-smoke.mjs` also checks the real database and HTTP authentication flow. It creates and removes a temporary local fixture, verifies concurrent single-use OTP/password resets and old-session revocation, and never calls an SMS endpoint. Its connection is fixed to `127.0.0.1:27018/ganitha_development`; it does not load `.env` or alter demo accounts.

Authentication accepts an `Authorization: Bearer <token>` header or an HttpOnly `token` cookie. Bearer auth takes precedence for native clients. Session claims include the actual user's ID and a token version; password reset increments that version and rejects older sessions. The logged-in identity/role comes from MongoDB. Public registration stays `/api/auth/signup`; `/api/user/create` and teaching-content mutations require an authenticated admin.

Password recovery is a three-step contract:

1. `POST /api/auth/forgot-password/send-otp` with `phonenumber`.
2. `POST /api/auth/forgot-password/verify-otp` with `phonenumber` and six-digit `code`; the response returns an opaque `resetToken` and `expiresIn: 600`.
3. `POST /api/auth/forgot-password/reset` with `phonenumber`, `password`, `confirmPassword` and `resetToken`. The hashed proof expires after ten minutes and is consumed atomically once. An OTP from an already verified signup cannot issue a session without password signin.

SMS uses Node's built-in fetch and the documented [SMSLenz JSON POST contract](https://smslenz.lk/developers/api). Provider failures are reported without logging OTPs, recipient numbers, balances or credentials. Real SMS delivery is not part of the automated tests. Cloudinary is configured only when an authorized upload is requested; missing keys return 503 and failed uploads return a sanitized 502. Paid-paper checkout requires separate PayHere merchant credentials and public callback URLs, which are not included in basic game setup.

The game build is served from `public/games/ganitha-run/` at `/games/ganitha-run/`, with explicit GLB, KTX2 and WASM MIME types. Game progress and results use the authenticated `/api/game` API and a separate game wallet; they do not award paid-paper or assessment credits.
