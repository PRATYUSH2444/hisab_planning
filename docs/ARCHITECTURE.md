# Hisab — System Architecture

## 1. High-Level System Overview

Hisab uses a **100% TypeScript Turborepo** with two client apps (`apps/web` and `apps/mobile`) communicating exclusively through an edge **API Gateway** to 6 specialized Hono microservices, backed by PostgreSQL (Neon), Redis (Upstash), Cloudflare R2, and an async Event Queue.

```mermaid
flowchart LR
  subgraph Clients["Clients (100% TypeScript)"]
    Web["apps/web<br/>React 19 + Vite + PWA"]
    Mob["apps/mobile<br/>Expo (iOS + Android)"]
  end

  GW["services/gateway<br/>Hono Edge Gateway<br/>Auth, Turnstile, Rate Limit"]

  subgraph Services["Microservices (Hono + TS)"]
    Auth["auth-svc<br/>Google, Apple, Email OTP"]
    Trip["trip-svc<br/>Trips, Seats, Plan, WS"]
    Ledger["ledger-svc<br/>Chukta Math, UPI, Revert"]
    Disc["discovery-svc<br/>Places, Reviews, Prices"]
    AI["ai-svc<br/>Concierge + Vision OCR"]
    Notify["notify-svc<br/>Push, Email, Cron"]
  end

  subgraph Data["Data & Infra"]
    PG[("PostgreSQL (Neon)<br/>Drizzle ORM")]
    Redis[("Redis (Upstash)<br/>Cache + Rate Limit + PubSub")]
    R2[("Cloudflare R2<br/>Receipts & Docs")]
    Queue["Event Queue<br/>QStash / CF Queues"]
  end

  Web -->|HTTPS / WSS| GW
  Mob -->|HTTPS / WSS| GW
  GW --> Auth
  GW --> Trip
  GW --> Ledger
  GW --> Disc
  GW --> AI

  Auth --> PG
  Trip --> PG
  Ledger --> PG
  Ledger --> R2
  AI --> R2
  Disc --> Redis
  Trip --> Redis

  Trip -->|Publish| Queue
  Ledger -->|Publish| Queue
  Queue -->|Consume| Notify
  Notify --> PG
```

---

## 2. Monorepo Directory Structure

```text
hisab/
├── apps/
│   ├── web/                    # React 19 + Vite + Tailwind 4 + PWA
│   └── mobile/                 # Expo + Expo Router + NativeWind (Play Store & App Store)
├── services/
│   ├── gateway/                # Port 3000: Auth middleware, Turnstile, rate limit, proxy
│   ├── auth-svc/               # Port 3001: Google, Apple, Email OTP, sessions, profile
│   ├── trip-svc/               # Port 3002: Trips, placeholder seats, invites, itinerary, WS
│   ├── ledger-svc/             # Port 3003: Expenses, 4 splits, simplify, settlements, R2 URLs
│   ├── discovery-svc/          # Port 3004: Google Places + review insights + Redis cache
│   ├── ocr-svc/                # Port 3005: Open-source OCR (Python Tesseract / EasyOCR + OpenCV regex parser - $0 cost)
│   └── notify-svc/             # Port 3006: Queue consumer (Expo Push + Resend + Cron)
├── packages/
│   ├── core/                   # Pure TS: money.ts, currencies.ts, split.ts, simplify.ts
│   ├── contracts/              # Zod schemas for APIs, AI tools, and Queue events
│   ├── db/                     # Drizzle ORM schemas, migrations, pooled client
│   ├── api-client/             # Shared typed fetch + TanStack Query hooks
│   └── i18n/                   # en.ts, hi.ts, i18next setup
├── docs/                       # Specifications & planning
├── AGENTS.md                   # AI coding agent rules
├── package.json                # pnpm workspaces
└── turbo.json                  # Turborepo pipeline
```

---

## 3. Core Flows

### A. Dual-Mode ("Tap OR Talk") Flow
Both manual UI screens and the AI Concierge share the exact same backend actions and frontend Card components:
- **Manual:** User taps `Explore` → filters `Veg Lunch` → taps `PlaceCard` `[ + Add to Day 2 ]` → calls `POST /api/trips/:id/itinerary`.
- **AI Chat:** User asks *"Veg lunch near Anjuna"* → `ai-svc` calls `discovery-svc` → streams `PlaceCard[]` → user taps `[ + Add to Day 2 ]` → calls the exact same `POST /api/trips/:id/itinerary`.

### B. Receipt OCR → Itemized Chukta Split
```mermaid
sequenceDiagram
  autonumber
  participant C as Web / Mobile
  participant L as ledger-svc
  participant R2 as Cloudflare R2
  participant AI as ai-svc (Vision)

  C->>L: POST /ledger/receipts/presign
  L-->>C: { uploadUrl, r2Key }
  C->>R2: PUT image binary
  C->>AI: POST /ai/ocr-receipt { r2Key, tripId }
  AI->>R2: Fetch image
  AI-->>C: { merchant, date, currency, items[], taxMinor, totalMinor }
  Note over C: User taps who shared each item
  C->>L: POST /trips/:id/expenses (exact shares + receiptKey)
  L-->>C: 201 { id }
```

### C. Real-Time Sync & Offline Queue
- **Online Sync:** `trip-svc` & `ledger-svc` publish `trip.updated` to Redis Pub/Sub → `trip-svc` WebSocket room broadcasts `{ tripId }` → connected clients run `queryClient.invalidateQueries(["trip", tripId])`.
- **Offline Queue:** On network failure (`ApiError(0, "offline")`), `apps/web` (IndexedDB via Workbox) and `apps/mobile` (`AsyncStorage`) queue `POST /expenses` mutations locally and replay them in order when connectivity returns.
