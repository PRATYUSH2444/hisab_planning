# AGENTS.md — Non-Negotiable Engineering Rules

> **For all AI Coding Agents & Contributors:** Read this file before touching any code in `hisab`. Every rule here is mandatory.

---

## 1. Language & Platform Rules
1. **100% TypeScript / JavaScript Only:**
   - Never introduce Dart/Flutter, Java/Kotlin/Maven/Gradle, Swift/Objective-C, or Python services.
   - Mobile binaries (`.aab` for Google Play Store, `.ipa` for Apple App Store) are built strictly in the cloud via **Expo EAS (`eas build`)**. Never require Android Studio or Xcode.
2. **Monorepo Discipline:**
   - Pure domain math and types belong in `packages/core` and `packages/contracts` (zero browser-only or Node/Worker-only globals).
   - Both `apps/web` and `apps/mobile` share `packages/core`, `packages/contracts`, `packages/api-client`, and `packages/i18n`.

## 2. Financial & Ledger Invariants (Chukta Core)
1. **Integer Minor Units Only:**
   - Every monetary amount is stored and calculated as a safe integer in the currency's minor unit (e.g., `125050` = `₹1,250.50` INR paise; `1500` = `¥1,500` JPY; `1234` = `1.234` KWD).
   - **NEVER** use floating-point numbers (`number` with decimals) for storage, addition, subtraction, or splitting.
   - Parse user input with `parseAmount()` and format only at the UI edge with `formatMoney()`.
2. **Exact Split Conservation:**
   - Every expense MUST satisfy `sum(shares.paid) === amount` and `sum(shares.owed) === amount`.
   - `shares` and `percent` splits MUST use the deterministic largest-remainder method (`splitByWeights()`).
3. **No Stored Balances & No Cross-Currency Mixing:**
   - Never store a `balance` column on `users` or `trips`. Derive balances dynamically from `expenses`, `expense_shares`, and `settlements` isolated per currency.
4. **Atomic Transactions:**
   - Every mutation in `ledger-svc` or `trip-svc` MUST write the domain row(s) AND the `activity` audit row inside **one PostgreSQL transaction**.

## 3. Product & Scope Guardrails
1. **Dual-Mode ("Tap OR Talk"):**
   - Every AI Concierge capability (planning, finding food/stays, logging expenses) MUST call the exact same backend APIs and render the exact same reusable UI Card components as the manual UI.
2. **Discovery Only in Phases 1–5:**
   - `discovery-svc` recommends Stays, Lunch/Dinner, and Explore spots with structured prices, ratings, AI-summarized review pros/cons, 1-click Call (`tel:`), and 1-click Maps directions.
   - **Do NOT** build direct Hotel/Flight/Train booking checkouts until **Phase 6+ (Future Enhancements)**.
3. **Apple App Store Compliance:**
   - Since Google Sign-In is offered, **Sign in with Apple** (`expo-apple-authentication`) MUST also be implemented on iOS.

## 4. Security & Privacy Rules
1. **Zero ID Enumeration:** Non-members accessing any `/trips/:id` route MUST receive `404 trip_not_found` (never `403`).
2. **Hashed Tokens:** Always SHA-256 hash session tokens and email OTP codes before storing in PostgreSQL.
3. **Origin & Bot Guard:** Validate `Origin` host on all web mutating requests; protect `/auth/email/start` with Cloudflare Turnstile + Redis IP & email rate-limiting.
4. **No `window.confirm`:** Use custom accessible confirmation sheets/dialogs on both Web and Mobile.

## 5. Bilingual Parity (EN + HI)
- Every user-facing string MUST exist in both `packages/i18n/en.ts` and `packages/i18n/hi.ts`.
- `hi.ts` MUST be strictly typed against `en.ts` so any missing key fails `pnpm typecheck`.

## 6. Definition of Done (Before Completing Any Milestone)
1. `pnpm typecheck` passes with 0 errors across all workspaces.
2. `pnpm test` passes all unit & integration tests.
3. All new API endpoints validate inputs with Zod (`packages/contracts`) and enforce auth + trip membership.
4. No hardcoded secrets or raw `fetch` bypassing `packages/api-client`.
