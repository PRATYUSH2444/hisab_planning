# Environment Variables, API Keys & Secrets

Copy `.env.example` to `.env` for local development. Service-specific templates also exist in `services/*/.env.example`, `apps/web/.env.example`, and `apps/mobile/.env.example`. Never commit real `.env` files, database credentials, or `.dump` backups to Git.

---

## Complete Inventory

| Variable | Provider / Component | Services | Local Dev | Production (Render / Vercel) |
|---|---|---|---|---|
| `NODE_ENV` | Runtime | All | `development` | `production` |
| `PORT` | Runtime | Gateway / Svc | `3000` (Gateway) | Auto-set (`10000` on Render) |
| `APP_URL` | Origin / CORS / Links | `gateway`, `ledger-svc`, `notify-svc` | `http://localhost:5173` | `https://your-app.vercel.app` |
| `WEB_URL` / `ALLOWED_ORIGINS` / `CORS_ORIGIN` | CORS Extra Origins | `gateway`, `notify-svc` | Optional | Comma-separated web domains |
| `DATABASE_URL` | **Neon PostgreSQL (Pooled)** | All DB services | Empty = embedded PGlite | **Required** (`-pooler` Neon URI) |
| `DATABASE_URL_UNPOOLED` | **Neon PostgreSQL (Direct)** | `@hisab/db` CLI | Empty = embedded PGlite | **Required** for `db:migrate` / `db:reset` |
| `DB_POOL_MAX` | `postgres` Pool | `@hisab/db` | `10` | `10` (or `20` on dedicated tier) |
| `AUTO_MIGRATE` | Migration Runner | `@hisab/db` | Auto in non-prod | `0` (Render `startCommand` runs `migrate.mjs`) |
| `PGLITE_DIR` | PGlite Local Storage | `@hisab/db` | Optional dir path | Unused in Postgres mode |
| `RECEIPT_SIGNING_SECRET` | HMAC / Sealed Tokens | `ledger-svc` | Optional in dev | **Required** (`openssl rand -hex 32`) |
| `AUTH_SECRET` | Fallback Secret | `ledger-svc` | Optional | Optional fallback if `RECEIPT_SIGNING_SECRET` unset |
| `CRON_SECRET` | Cron Auth (`POST /api/cron/tick`) | `gateway` | Set for cron testing | **Required** (must match GitHub Actions secret) |
| `INTERNAL_SERVICE_SECRET` | Inter-service Auth | `service-kit` | Optional | **Required** if services split across hosts |
| `DEV_LOGIN` | OTP Dev Bypass | `gateway`, `auth-svc` | `1` | **Unset / `0`** |
| `DISABLE_DEMO_LOGIN` | Demo Login Gate | `auth-svc` | `0` | **`1` (recommended)** |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | **Cloudflare R2 (Recommended Private Vault)** | `ledger-svc` | Empty = Postgres blob | **Recommended** for private receipt/QR storage |
| `BLOB_READ_WRITE_TOKEN`, `BLOB_ACCESS` | **Vercel Blob (Private/Public)** | `ledger-svc`, `notify-svc` | Empty = Postgres blob | Use if not using R2 (`BLOB_ACCESS=private` default) |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | **Upstash Redis** | `service-kit`, `auth-svc`, `discovery-svc` | Empty = in-memory ring | **Recommended** for rate limits & multi-instance SSE/poll |
| `RESEND_API_KEY` | **Resend** | `auth-svc`, `notify-svc` | Empty = disabled | **Required** for OTP & digest emails |
| `EMAIL_FROM` | **Resend** | `auth-svc`, `notify-svc` | Optional | **Required** (`Hisab <noreply@yourdomain.com>` on verified domain) |
| `NOTIFY_DAILY_LIMIT` | Email Budget Cap | `notify-svc` | `90` | `90` (or match Resend tier) |
| `GOOGLE_CLIENT_ID` | Google OAuth | `auth-svc` | Optional | Required for Google Sign-In |
| `APPLE_CLIENT_ID` | Sign in with Apple | `auth-svc` | Optional | Required for iOS Apple Sign-In |
| `CLOUDFLARE_TURNSTILE_SITE_KEY`, `CLOUDFLARE_TURNSTILE_SECRET` | Cloudflare Turnstile | `auth-svc` | Optional | Recommended bot protection on OTP start |
| `GEMINI_API_KEY` | Google AI Studio | `ai-svc`, `discovery-svc` | Optional (regex OCR fallback) | Required for Gemini OCR/concierge |
| `GOOGLE_PLACES_API_KEY` | Google Maps Platform | `discovery-svc` | Optional (mock fallback) | Required for live Places search |
| `EXPO_ACCESS_TOKEN` | Expo Push | `notify-svc` | Optional | Required for Expo mobile push |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web Push | `auth-svc`, `notify-svc` | Optional | Required for browser push subscriptions |
| `VITE_API_URL`, `API_PROXY_TARGET` | Vite Frontend | `apps/web` | `API_PROXY_TARGET=http://localhost:3000` | Unset (uses Vercel rewrite) or Gateway URL |
| `EXPO_PUBLIC_API_URL` | Expo Mobile App | `apps/mobile` | `http://localhost:3000/api` | `https://your-gateway.onrender.com/api` |
