# 🌐 Hisab Production Deployment Guide: GitHub, Render, & Vercel

This guide provides the complete, step-by-step instructions and environment variable reference for deploying **Hisab** to production using **GitHub**, **Render** (Backend API Gateway & PostgreSQL), and **Vercel** (Frontend Web App).

---

## 🏛️ System Architecture Topology

```
┌────────────────────────────────────────────────────────┐
│                      End Users                         │
│             (Web Browsers / Mobile PWA)                │
└───────────────────────────┬────────────────────────────┘
                            │
                            ▼
┌────────────────────────────────────────────────────────┐
│                  Vercel (Frontend)                     │
│  • React 19 SPA + Vite + Tailwind CSS                  │
│  • Rewrites /api/* to Render API Gateway               │
│  • Domain: https://hisab.vercel.app                    │
└───────────────────────────┬────────────────────────────┘
                            │ /api/* (HTTPS)
                            ▼
┌────────────────────────────────────────────────────────┐
│                   Render (Backend)                     │
│  • Node.js API Gateway (services/gateway)              │
│  • Modular Microservices (auth, trip, ledger, ocr)     │
│  • Domain: https://hisab-api.onrender.com              │
└──────────────┬───────────────────────────┬─────────────┘
               │                           │
               ▼                           ▼
┌──────────────────────────────┐ ┌──────────────────────────────┐
│     Render / Neon Postgres   │ │    Zero-Cost Open-Source     │
│     (DATABASE_URL)           │ │    Receipt OCR & Split Engine│
│     • Auto-migrated schema   │ │    • Instant regex parsing   │
│     • Integer paise balances │ │    • Exact debt conservation │
└──────────────────────────────┘ └──────────────────────────────┘
```

---

## 📦 Step 1: Push Code to GitHub

Your local repository in `C:\Users\praka\Downloads\hisab` has already been initialized with a clean git history and committed on branch `main`.

1. Go to [GitHub.com/new](https://github.com/new) and create a new repository named `hisab` (Public or Private). **Do not check** "Add README" or ".gitignore" (these already exist in your local code).
2. Open PowerShell in your project folder (`C:\Users\praka\Downloads\hisab`) and link your GitHub remote:

```powershell
cd C:\Users\praka\Downloads\hisab
git remote add origin https://github.com/<YOUR_GITHUB_USERNAME>/hisab.git
git branch -M main
git push -u origin main
```

---

## 🚀 Step 2: Deploy Backend to Render

Render hosts the Node.js API Gateway and PostgreSQL database.

### Option A: 1-Click Render Blueprint (Recommended)

The repository includes a ready-to-use [`render.yaml`](../render.yaml) file.

1. Log in to your [Render Dashboard](https://dashboard.render.com/).
2. Click **New +** > **Blueprint**.
3. Connect your `hisab` GitHub repository.
4. Render will automatically detect [`render.yaml`](../render.yaml) and configure:
   - **PostgreSQL Database:** `hisab-db` (free tier)
   - **Web Service:** `hisab-api` (Node runtime)
   - Automatically binds `DATABASE_URL` from `hisab-db` to `hisab-api`.
5. Click **Apply**. Render will build and deploy the gateway.

### Option B: Manual Web Service Setup on Render

If you prefer to configure manually or use an external database (e.g. Neon or Supabase):

1. **Create Web Service:**
   - Click **New +** > **Web Service**.
   - Connect your GitHub repository.
   - **Runtime:** `Node`
   - **Build Command:**
     ```bash
     corepack enable && corepack prepare pnpm@9.12.0 --activate && pnpm install
     ```
   - **Start Command:**
     ```bash
     pnpm --filter @hisab/gateway start
     ```
   - **Health Check Path:** `/api/health`
2. **Environment Variables on Render:**
   Configure the following in the **Environment** tab of your Render service:

| Key | Suggested Value | Description |
| :--- | :--- | :--- |
| `NODE_ENV` | `production` | Enables production mode |
| `PORT` | `10000` | Render's internal routing port (auto-set by Render) |
| `DATABASE_URL` | `postgresql://...` | Connection string to your PostgreSQL database (Render Postgres, Neon, or Supabase). If empty, falls back to embedded PGlite. |
| `APP_URL` | `https://hisab.vercel.app` | URL of your frontend on Vercel. Grants CORS & Origin authorization. |
| `ALLOWED_ORIGINS` | `https://*.vercel.app,https://hisab.vercel.app` | Comma-separated allowed origins for preview & production domains. |
| `DEV_LOGIN` | `0` | Set to `0` in production (requires real OTP). Set to `1` if you want instant dev OTP bypass for testing. |
| `RESEND_API_KEY` | `re_...` *(Optional)* | Your Resend API key for sending real 6-digit login verification codes. |
| `EMAIL_FROM` | `Hisab <hello@yourdomain.com>` | Sender email header for outgoing transactional emails. |
| `GOOGLE_CLIENT_ID` | `...apps.googleusercontent.com` *(Optional)* | Google OAuth Client ID for 1-tap Google Sign-In. |
| `APPLE_CLIENT_ID` | `com.yourdomain.hisab` *(Optional)* | Apple Service ID for Sign in with Apple. |

---

## ⚡ Step 3: Deploy Frontend to Vercel

Vercel provides edge caching, instant global CDN distribution, and automated preview deployments for the web app.

### Configuration Options on Vercel

1. Log in to [Vercel](https://vercel.com/) and click **Add New...** > **Project**.
2. Import the `hisab` repository.
3. Configure project settings:
   - **Framework Preset:** `Vite`
   - **Root Directory:** Edit and set to `apps/web` (OR leave at root, both are supported via [`vercel.json`](../vercel.json)).
   - **Build Command:** `pnpm --filter @hisab/web build`
   - **Output Directory:** `dist` (if root directory is `apps/web`) or `apps/web/dist` (if root directory is `./`).
4. **Environment Variables on Vercel:**

| Key | Suggested Value | Description |
| :--- | :--- | :--- |
| `VITE_API_URL` | `https://hisab-api.onrender.com/api` | Direct API Gateway endpoint on Render. *(Optional: if omitted, requests route through the `/api` reverse proxy configured in `vercel.json`).* |

5. Click **Deploy**. Vercel will bundle the SPA and issue a production URL (e.g. `https://hisab.vercel.app`).

---

## 🔄 Step 4: Final Connection & Verification

Once both deployments are active:

1. **Update Vercel proxy URL in `vercel.json` (if using reverse proxy):**
   In [`apps/web/vercel.json`](../apps/web/vercel.json), replace `https://hisab-api.onrender.com/api/$1` with your actual Render backend URL.
2. **Update `APP_URL` on Render:**
   In Render dashboard > `hisab-api` > **Environment**, set `APP_URL` to your actual Vercel URL (e.g. `https://hisab.vercel.app`).
3. **Verify the Live Pipeline:**
   - Open your Vercel URL in your browser.
   - Log in using your email.
   - Create a group, add expenses, scan a receipt with **Scan Bill** or paste text with **Parse Bill**.
   - Confirm that the `✓ Math Verified` badge appears and the itemized split commits to the ledger.

---

## 📋 Comprehensive Environment Variable Matrix

```env
# ==============================================================================
# HISAB PRODUCTION ENVIRONMENT CONFIGURATION
# ==============================================================================

# ------------------------------------------------------------------------------
# 1. RENDER (BACKEND / GATEWAY)
# ------------------------------------------------------------------------------
NODE_ENV=production
PORT=10000

# PostgreSQL Connection (Render Managed DB, Neon, Supabase, or AWS RDS)
DATABASE_URL=postgresql://user:password@host:5432/hisab?sslmode=require

# Frontend CORS & Origin Whitelisting
APP_URL=https://hisab.vercel.app
ALLOWED_ORIGINS=https://hisab.vercel.app,https://*.vercel.app

# Authentication Controls (0 = Production OTP; 1 = Dev bypass code)
DEV_LOGIN=0

# Transactional Email (Resend - https://resend.com)
RESEND_API_KEY=re_123456789
EMAIL_FROM=Hisab <hello@yourdomain.com>

# Google & Apple OAuth (Optional)
GOOGLE_CLIENT_ID=
APPLE_CLIENT_ID=

# ------------------------------------------------------------------------------
# 2. VERCEL (FRONTEND / WEB)
# ------------------------------------------------------------------------------
# Direct Backend Gateway URL (Optional - leave blank if using vercel.json proxy)
VITE_API_URL=https://hisab-api.onrender.com/api
```
