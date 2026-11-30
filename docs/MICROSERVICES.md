# Hisab — Microservices Specification

All 7 services are built with **Hono + TypeScript**, validate all payloads via **`packages/contracts` (Zod)**, and communicate internally using `x-internal-secret: INTERNAL_SERVICE_SECRET` and `x-user-id`.

---

## 1. `services/gateway` (Port 3000)
- **Role:** Public edge entry point (`/api/v1/*`).
- **Responsibilities:**
  - Verify `Origin` host on all non-GET/HEAD browser requests (`403 bad_origin`).
  - Verify **Cloudflare Turnstile** token on `/auth/email/start`.
  - Enforce Redis sliding-window rate limits (per IP & per user).
  - Validate `hisab_session` cookie (Web) or `Authorization: Bearer <token>` (Mobile) against `sessions` (SHA-256) and inject `x-user-id` header.
  - Reverse-proxy requests to the 6 downstream services.

---

## 2. `services/auth-svc` (Port 3001)
- **Role:** Authentication, session lifecycle, and user preferences.
- **Endpoints:**
  - `GET /config` — Returns `{ googleClientId, appleClientId, emailLogin }`.
  - `POST /auth/google` — Verifies Google ID token (`jose`), creates/links user, auto-claims `trip_members` seats matching email, starts session.
  - `POST /auth/apple` — Verifies Apple identity token (`jose` against Apple JWKS), creates/links user, auto-claims seats, starts session.
  - `POST /auth/email/start` — Generates 6-digit OTP (30s cooldown per email, Turnstile + IP rate-limited), stores SHA-256 hash in `email_otps`, sends via Resend (or returns `devCode` when `DEV_LOGIN=1`).
  - `POST /auth/email/verify` — Validates OTP (10m TTL, max 5 attempts), creates/finds user, auto-claims seats, starts session.
  - `POST /auth/logout` — Deletes session row and clears cookie.
  - `GET /me`, `PATCH /me` — Read/update `name`, `lang`, `currency`, `avatar`, `upiId`, `pushToken`, `notifyGroup`, `notifyExpense`, `notifyPayment`.

---

## 3. `services/trip-svc` (Port 3002)
- **Role:** Trips (upgraded Chukta Groups), placeholder seats, invites, day-by-day itinerary, and live WebSockets.
- **Endpoints:**
  - `GET /friends` — Up to 30 suggested friends from past non-deleted trips.
  - `GET /trips` — User's trips with member/expense/settlement counts, `budgetMinor`, `totalSpentMinor`, and `mine` net per currency.
  - `POST /trips` — Creates trip + creator's seat + `group_created` activity in one transaction.
  - `GET /trips/:id` — Full `TripDetail` (members, itinerary, cursor-paginated expenses, settlements). Non-members get `404 trip_not_found`.
  - `PATCH /trips/:id` — Update `name`, `type`, `destination`, `currency`, `budgetMinor`, `simplify`, `startDate`, `endDate`.
  - `DELETE /trips/:id` — Soft-delete trip + notify all members.
  - `POST /trips/:id/invite/rotate` — Rotate `invite_token`.
  - `POST /trips/:id/members`, `PATCH /trips/:id/members/:memberId`, `DELETE /trips/:id/members/:memberId` — Manage placeholder seats (max 50).
  - `GET /invites/:token`, `POST /invites/:token/join` — Preview & join/claim seat atomically.
  - `POST /trips/:id/itinerary`, `PATCH /itinerary/:itemId`, `DELETE /itinerary/:itemId`, `PUT /trips/:id/itinerary/reorder` — Day-by-day plan management.
  - `WS /ws/trips/:id` — Live room for query invalidation.

---

## 4. `services/ledger-svc` (Port 3003)
- **Role:** Chukta financial engine, R2 receipt presigning, settlements, and activity revert.
- **Endpoints:**
  - `POST /ledger/receipts/presign` — Returns presigned Cloudflare R2 PUT URL + `r2Key`.
  - `GET /ledger/receipts/:key` — Returns short-lived presigned R2 GET URL (verified trip member only).
  - `POST /trips/:id/expenses`, `PUT /expenses/:id`, `DELETE /expenses/:id` — Validates `sum(paid) === sum(owed) === amount` (all integer minor units), writes expense + shares + `activity` in 1 transaction, publishes Queue event.
  - `POST /trips/:id/settlements`, `DELETE /settlements/:id` — Records/soft-deletes payment (`cash`, `upi`, `bank`, `other`).
  - `GET /activity` — Cursor-paginated activity feed across user's trips with `canRevert` flags.
  - `POST /activity/:id/revert` — 1-tap Undo for `group_deleted`, `expense_deleted`, `payment_deleted`.

---

## 5. `services/discovery-svc` (Port 3004)
- **Role:** Structured Stays, Food (Lunch/Dinner), and Explore recommendations (no booking checkout).
- **Endpoints:**
  - `POST /discovery/search` — Input: `{ query?, category: "stay"|"food"|"explore", lat, lng, radiusMeters, maxPriceLevel?, vegOnly? }`.
    - Checks Redis cache (`places:<hash>`, 6h TTL).
    - Queries **Google Places API (New)** for places, ratings, price level, phone, coordinates, and top reviews.
    - Summarizes reviews into structured `pros[]` and `cons[]` bullets.
    - Returns `PlaceSuggestion[]` with `phone`, `mapsUrl`, `priceLabel`, `rating`, `reviewCount`.

---

## 6. `services/ai-svc` (Port 3005)
- **Role:** Streaming AI Travel Concierge + Vision Receipt OCR.
- **Endpoints:**
  - `POST /ai/chat` — Vercel AI SDK streaming endpoint with trip context (destination, dates, GPS, budget, members). Executes tool calls against `discovery-svc`, `trip-svc`, and `ledger-svc`, returning structured UI card payloads (`PlaceCard`, `ItineraryProposalCard`, `ExpenseConfirmCard`).
  - `POST /ai/ocr-receipt` — Input: `{ r2Key, tripId }`. Fetches receipt image from R2, runs Vision LLM with strict Zod schema, returns `{ merchant, date, currency, items[], taxMinor, totalMinor }`.

---

## 7. `services/notify-svc` (Port 3006)
- **Role:** Async Queue consumer & scheduled cron jobs.
- **Endpoints & Crons:**
  - `POST /events/consume` — Verifies QStash signature; processes `expense.added`, `expense.updated`, `expense.deleted`, `settlement.added`, `member.added`, `group.deleted`.
  - Sends **Expo Push Notifications** (`EXPO_ACCESS_TOKEN`) to users with `push_token`.
  - Sends **Resend** emails (respecting `notify_*` flags and 80/day instant cap, queuing overflow in `email_outbox`).
  - `Cron (02:30 UTC daily)` — Sends daily email digest (up to 95/day) + cleans up expired `sessions` and `email_otps`.
