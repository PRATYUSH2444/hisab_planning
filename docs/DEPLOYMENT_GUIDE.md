# Hisab Production Deployment Guide: Neon, Render, Vercel & Cloudflare R2 / Resend

This guide covers end-to-end production setup for the upgraded **Hisab** stack:
- **Database:** Neon PostgreSQL 18+ (Versioned SQL migrations via `packages/db/migrate.mjs`)
- **Backend Gateway + Modular Services:** Render Web Service (`services/gateway/dist/server.mjs`)
- **Frontend SPA:** Vercel (`apps/web`, rewriting `/api/*` via `vercel.json`)
- **Object Vault (Receipts & QRs):** Cloudflare R2 (recommended, private by default) or Vercel Blob
- **Cache & Real-Time Fan-Out:** Upstash Redis REST (`service-kit`) + SSE / `/api/events/poll`
- **Email & Maintenance Cron:** Resend + GitHub Actions / Render Cron hitting `POST /api/cron/tick`

---

## 1. Database Setup (Neon)

1. Copy both connection strings from **Neon Console → Connect**:
   - **Pooled connection** (`-pooler` hostname) → set as `DATABASE_URL` in Render.
   - **Direct connection** (`Connection pooling` OFF) → set as `DATABASE_URL_UNPOOLED` in Render (and local `.env` when running CLI migrations).
2. Run migrations from local repo root (never exposes secrets):
   ```powershell
   pnpm db:status
   pnpm db:migrate
   ```
   (For a clean-slate reset when no user data needs preserving: `pnpm db:reset`.)

---

## 2. Object Storage Setup (Cloudflare R2 Recommended, or Vercel Blob)

Receipt images (`<= 10 MB`) and profile UPI QRs are served **only** through HMAC-signed `/api/ledger/receipts/view` tokens (never raw public object URLs).

- **Option A — Cloudflare R2 (Recommended, 10 GB free, private by default):**
  1. Create a private bucket (e.g. `hisab-receipts`) and an Object Read & Write API token.
  2. Set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` in Render.
- **Option B — Vercel Blob:**
  1. Create a Blob store in Vercel Storage and copy `BLOB_READ_WRITE_TOKEN` into Render.

---

## 3. Resend Email & Security Secrets (Render Environment)

Set these in **Render → Web Service → Environment**:
1. `NODE_ENV=production`
2. `APP_URL=https://your-app.vercel.app`
3. `DATABASE_URL=<Neon pooled URL>` and `DATABASE_URL_UNPOOLED=<Neon direct URL>`
4. `RECEIPT_SIGNING_SECRET=<32+ byte random hex from: openssl rand -hex 32>`
5. `CRON_SECRET=<32+ byte random hex>`
6. `RESEND_API_KEY=<re_...>`
7. `EMAIL_FROM=Hisab <noreply@yourdomain.com>` (MUST belong to a verified Resend domain!)
8. `DISABLE_DEMO_LOGIN=1` (prevents public access to demo accounts)
9. Ensure `DEV_LOGIN` is **unset / removed** in production!
10. Optional scale/feature keys: `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `GOOGLE_CLIENT_ID`, `GEMINI_API_KEY`, `GOOGLE_PLACES_API_KEY`.

**Render Build & Start Commands** (configured in `render.yaml`):
- **Build Command:** `pnpm install --frozen-lockfile && pnpm --filter @hisab/gateway exec node build.mjs`
- **Start Command:** `node packages/db/migrate.mjs && node services/gateway/dist/server.mjs`
- **Health Check Path:** `/api/health`

---

## 4. Automated Maintenance Cron (`/api/cron/tick`)

`.github/workflows/keep-warm.yml` triggers `POST /api/cron/tick` every 12 minutes when `CRON_SECRET` is configured in **GitHub Repository Secrets**:
- Purges expired `sessions`, `email_otps`, `idempotency_keys`, and revoked `public_links` (>7 days old)
- Purges soft-deleted `receipt_blobs` (>7 days) and unreferenced orphan `receipt_blobs` (>24 hours) across R2/Blob/Postgres
- Retries/flushes `email_outbox` digests & direct alerts with exponential backoff (`attempts < 5`)
- Posts due `recurring_bills`

---

## 5. Frontend Deployment (Vercel)

1. Connect the repo in Vercel and confirm `vercel.json` points `/api/:path*` to your Render gateway URL.
2. Redeploy Vercel after updating `vercel.json` or `VITE_API_URL` if changed.
