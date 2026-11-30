# Hisab — Complete Phase & Milestone Roadmap

**Platforms:** Web (Chrome, Safari, PWA), Android (Play Store), iOS (App Store)  
**Stack:** 100% TypeScript (`pnpm` + `Turborepo`, React 19/Vite Web, Expo/NativeWind Mobile, 7 Hono Microservices, PostgreSQL + Drizzle ORM, Redis, Cloudflare R2, Vercel AI SDK, Google Places, Razorpay, Resend, Expo Push).

---

## Phase 1: Foundation, Monorepo & Design System
**Goal:** Set up the 100% TypeScript monorepo, shared Chukta financial math, database, and unified UI tokens across Web & Mobile.

- **Milestone 1.1 — Monorepo & Tooling (`Turborepo` + `pnpm`)**
  - Initialize `apps/web`, `apps/mobile`, `services/*`, `packages/core`, `packages/contracts`, `packages/db`, `packages/api-client`, `packages/i18n`.
  - Configure shared `tsconfig.base.json`, ESLint, Prettier, Vitest.
  - *Achievement:* `pnpm typecheck` and `pnpm test` run cleanly across all workspaces.

- **Milestone 1.2 — Shared Chukta Financial Core (`packages/core`, `packages/contracts`, `packages/i18n`)**
  - Port & test integer minor-unit math (`money.ts`), 160 ISO 4217 currencies (`currencies.ts`), Indian digit grouping, 4 split modes (`equal`, `exact`, `percent`, `shares` via largest-remainder), and $n-1$ greedy debt simplification + pairwise netting (`simplify.ts`).
  - Define Zod schemas for all APIs, AI tools, and Queue events in `packages/contracts`.
  - Set up strictly typed `en.ts` and `hi.ts` translations in `packages/i18n`.
  - *Achievement:* 100% unit test coverage on money, splits, and simplification edge cases.

- **Milestone 1.3 — Minimal UI Design System (`apps/web` & `apps/mobile`)**
  - Implement Chukta palette (Warm Canvas `#F6F5F1`, Obsidian Dark `#0F0E17`, Deep Indigo `#2B2A7A`, Saffron `#F4A93B`, Teal `#0E7C70`, Coral `#C2412F`), tabular `.num` typography, Zero-flash Dark/Light/System theme, and EN/HI language toggle.
  - Build core primitives: `Card`, `PrimaryButton`, `Sheet`/`BottomSheet`, `ConfirmSheet`, `Avatar` (emoji+color), `Money`, `CurrencyPicker`, 4-tab navigation + floating action pill.
  - *Achievement:* Both Web and Expo Mobile render identical themed shells with zero layout flicker.

- **Milestone 1.4 — Database & Edge Gateway (`packages/db`, `services/gateway`)**
  - Create PostgreSQL (Neon) + Drizzle ORM schemas and initial migrations.
  - Build `gateway` (Hono): CORS/Origin guard, Cloudflare Turnstile verification, Redis sliding-window rate limiting, session/JWT verification, and reverse-proxy routing to internal services.
  - *Achievement:* Migrations apply cleanly; gateway health check, auth guard, and rate-limiter pass.

---

## Phase 2: Auth, Trips & Complete Chukta Billing Engine
**Goal:** Complete user accounts, Trip groups, and the full Chukta expense-splitting & UPI settlement engine.

- **Milestone 2.1 — Auth & Profile (`services/auth-svc`)**
  - Implement Google Sign-In, **Apple Sign-In** (mandatory for iOS), and 6-digit Email OTP (SHA-256 hashed, 10m TTL, 5 tries, 30s cooldown, Resend).
  - Profile management: name, emoji+color avatar, default currency, language, UPI ID (for receiving settlements), notification switches.
  - *Achievement:* Users sign in seamlessly on Web, Android, and iOS; expired sessions/OTPs cleaned by cron.

- **Milestone 2.2 — Trips, Placeholder Seats & Invite Links (`services/trip-svc`)**
  - CRUD for Trips (name, type, destination, start/end dates, currency, budget target, simplify toggle).
  - Placeholder seats (`user_id IS NULL`) + auto-claim on email signup + `/join/:token` Universal/App deep-links + invite token rotation.
  - Friend suggestions from past co-members.
  - *Achievement:* Multiple users join via invite link or email and claim seats atomically.

- **Milestone 2.3 — Complete Chukta Ledger & UPI Settle (`services/ledger-svc`)**
  - Add/Edit/Delete Expenses (10 categories, 4 split modes, single & multi-payer).
  - Record/Delete Settlements (`cash`, `upi`, `bank`, `other`) + **1-tap `upi://pay` deep-link & QR code**.
  - **Trip Budget Progress Bar** (*"Spent ₹28,400 / ₹40,000"*) + per-currency balances + optional FX summary view.
  - Cursor-paginated Activity Feed + **1-tap Revert/Undo** for soft-deleted trips, expenses, and settlements.
  - *Achievement:* Full billing, multi-payer splits, simplify debts, UPI QR, and 1-tap revert verified end-to-end.

---

## Phase 3: Zero-Cost Open-Source Receipt OCR & Itemized Splitting
**Goal:** Eliminate manual bill typing without any paid AI/LLM API costs. Snap a receipt, store it in the R2 Vault, extract line items with open-source OCR (Python Tesseract / EasyOCR + OpenCV), and split individual items with a tap-to-claim UI.

- **Milestone 3.1 — Receipt & Document Vault (`Cloudflare R2` + `ledger-svc`)**
  - Presigned R2 upload/download URLs for receipt photos and trip bills (100% free within R2's 10GB free tier and zero egress fees).
  - Attach high-resolution receipt images or PDFs directly to any Expense.
  - *Achievement:* Camera/gallery upload on Mobile & Web stores and previews receipts securely without server bandwidth load.

- **Milestone 3.2 — Open-Source Python OCR & Rule-Based Line-Item Parser (`services/ocr-svc`)**
  - Zero-API-cost OCR pipeline using **Python (FastAPI + `pytesseract` / `easyocr` + OpenCV preprocessing)**:
    - Image preprocessing: Grayscale, deskew, contrast stretching, and adaptive OTSU thresholding for faded thermal paper.
    - Rule-based regex extraction: Merchant name, date (`DD/MM/YYYY`), currency symbol, individual line items with quantities and prices, taxes (`CGST`, `SGST`, `VAT`), service charge, and grand total.
    - Client-side fallback option via `tesseract.js` running in WebAssembly (0 server CPU cost).
  - *Achievement:* Scans receipts with zero recurring LLM fees, producing structured integer minor-unit JSON.

- **Milestone 3.3 — Tap-to-Claim Itemized Bill Splitting UI (`apps/web` & `apps/mobile`)**
  - Interactive itemized screen: Tap member badges on each extracted dish to assign who shared it.
  - Proportional tax & tip redistribution via the deterministic largest-remainder algorithm (`splitByWeights`).
  - Manual inline editing: Quickly adjust any blurry line item or price with instant total re-validation.
  - *Achievement:* Splitting complex restaurant or supermarket bills between group members takes under 15 seconds with zero penny loss.

---

## Phase 4: Smart Stay, Food & Explore Discovery (AI + Manual)
**Goal:** Recommend the best stays, lunch/dinner spots, and attractions near the user or destination—with **structured prices, ratings, AI review summaries, 1-click Call, and 1-click Maps** (no booking checkout yet).

- **Milestone 4.1 — Places, Reviews & Price Aggregation (`services/discovery-svc`)**
  - Integrate **Google Places API (New)** + Redis caching (6h TTL).
  - Summarize top reviews into structured `PlaceSuggestion` cards: Name, Category (`stay`, `food`, `explore`), Photos, Estimated Price/Tier, Rating + Review Count, AI Pros & Cons, 1-click Call (`tel:`), 1-click Google/Apple Maps link.
  - *Achievement:* Location queries return fast, cached, structured multi-option cards.

- **Milestone 4.2 — Manual Explore Tab & Day-by-Day Planner (`apps/web` & `apps/mobile`)**
  - **Explore Tab:** Filter by Stays / Food / Explore, Budget, Veg/Non-veg, Rating (`4.0+`), Distance, and List/Map view.
  - **Plan Tab:** Day 1, Day 2... visual timeline with manual add/edit/reorder/delete and 1-tap Navigate.
  - *Achievement:* Users browse multiple stay/food suggestions, inspect review pros/cons, call/navigate, and build trip plans manually.

- **Milestone 4.3 — AI Travel Concierge (`services/ai-svc`)**
  - Streaming Vercel AI SDK orchestrator with trip context (dates, destination, GPS, budget, members).
  - Tool-calls to `discovery-svc`, `trip-svc`, and `ledger-svc` rendering the exact same reusable **PlaceCard**, **ItineraryCard**, and **ExpenseConfirmCard** inline in chat.
  - *Achievement:* Both AI Chat and Manual UI share 100% of cards and backend actions ("Tap OR Talk").

---

## Phase 5: Real-Time Sync, Push Notifications & Store Launch
**Goal:** Live multi-device sync, offline support, and publishing to Web, Google Play Store, and Apple App Store.

- **Milestone 5.1 — Event Bus, Push & Email Digest (`services/notify-svc`)**
  - Wire Upstash QStash / CF Queues for async events (`expense.added`, `trip.updated`, `member.added`).
  - Send **Expo Push Notifications** (iOS/Android) + **Resend** emails (80/day cap + `02:30 UTC` digest cron).
  - *Achievement:* Expense and trip updates trigger instant push & email alerts.

- **Milestone 5.2 — Real-Time WebSockets & Offline Mode**
  - WebSocket rooms per trip (`trip-svc` + Redis Pub/Sub) to invalidate TanStack Query caches live across devices.
  - Offline PWA (`vite-plugin-pwa`) + Mobile `AsyncStorage` mutation queue for offline expense entry.
  - *Achievement:* Offline expenses sync automatically on reconnect; online friends see updates instantly.

- **Milestone 5.3 — Security Hardening, CI/CD & Store Submission**
  - GitHub Actions: `vitest`, `typecheck`, Playwright E2E, Drizzle migrations, automated service deploys.
  - **Expo EAS Cloud Build** (`eas build --platform all` + `eas submit`) → live on **Web**, **Google Play Store**, and **Apple App Store**.
  - *Achievement:* Production apps live across all 3 platforms.

---

## Future Enhancements (Phase 6+ — After Core Launch)
1. **Direct Hotel & Stay Booking:** Integrate **LiteAPI / TBO / Hotelbeds** + **Razorpay** in-chat checkout (auto-creates Chukta expense + saves voucher in R2).
2. **Flight & Bus Booking:** Integrate **Duffel / TBO / RedBus** for in-app ticket booking.
3. **Train Search & Alerts:** Train schedules, PNR alerts, and IRCTC partner integration.
4. **Curated Local Partner Tie-Ups:** Direct listings and group discounts with hostels, cafes, and tour operators.
