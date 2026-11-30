# Hisab (हिसाब)

**Hisab** is a complete, AI-first **Travel Management & Group Expense OS** for **Web (Chrome, Safari, PWA)**, **Android (Play Store)**, and **iOS (App Store)**—built 100% in **TypeScript** with a lightweight microservices architecture.

It combines:
- **Complete Chukta Financial Engine:** Integer minor-unit math across 160 ISO 4217 currencies, Indian digit grouping (`1,23,456`), 4 split modes (`equal`, `exact`, `percent`, `shares`), multi-payer expenses, $n-1$ debt simplification + pairwise mode, placeholder seats & invite links, 1-tap `upi://pay` QR settlements, Trip Budget bar, and 1-tap Revert/Undo.
- **Receipt OCR & Itemized Splitting:** Snap a bill → stored in Cloudflare R2 → AI Vision extracts line items, taxes, and total → tap-to-assign itemized splitting.
- **Smart Discovery (Stays, Food, Explore):** AI + Manual discovery with structured prices, ratings, AI-summarized review pros & cons, 1-click Call (`tel:`), 1-click Google/Apple Maps, and 1-tap Add to Trip Plan.
- **Dual-Mode ("Tap OR Talk"):** Every action works both via clean manual UI and via streaming AI Concierge chat rendering interactive cards.

---

## Tech Stack (100% TypeScript)

| Layer | Choice |
|---|---|
| **Monorepo** | `pnpm` workspaces + `Turborepo` |
| **Web App** | React 19, TypeScript, Vite, Tailwind CSS 4, React Router, TanStack Query, `vite-plugin-pwa` |
| **Mobile App** | Expo (React Native), Expo Router, NativeWind, `expo-apple-authentication` (EAS Cloud Build — zero Android Studio/Xcode) |
| **Microservices** | 7 Hono (TypeScript) services (`gateway`, `auth-svc`, `trip-svc`, `ledger-svc`, `discovery-svc`, `ai-svc`, `notify-svc`) |
| **Database & Cache** | PostgreSQL (Neon) + Drizzle ORM, Redis (Upstash) |
| **Storage & Queue** | Cloudflare R2 (receipts/docs), Upstash QStash / Cloudflare Queues |
| **AI & Places** | Vercel AI SDK (Gemini / OpenAI), Google Places API (New) |
| **Payments & Comms** | `upi://pay` (P2P settle), Razorpay (checkout/future bookings), Resend (email), Expo Push (mobile) |

---

## Documentation Index

Start with these specifications before writing code:

- [AGENTS.md](AGENTS.md) — Non-negotiable engineering rules, financial invariants, and verification checklist.
- [docs/ROADMAP.md](docs/ROADMAP.md) — Complete 6-phase, milestone-by-milestone build plan (`M1.1` → `M6.3` + Future Enhancements).
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — System overview, monorepo tree, sync/async flows, WebSockets & offline sync.
- [docs/MICROSERVICES.md](docs/MICROSERVICES.md) — Service boundaries, routes, Zod contracts, and error codes for all 7 services.
- [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md) — Complete PostgreSQL + Drizzle ORM schema and indexing rules.
- [docs/UI_UX_SPEC.md](docs/UI_UX_SPEC.md) — Design tokens, navigation shell, screen specs, Dual-Mode cards, and EN/HI i18n.
- [docs/ENV_AND_KEYS.md](docs/ENV_AND_KEYS.md) — Required API keys, secrets, and `.env.example` reference.

---

## Planned Workspace Commands

```sh
pnpm install
cp .env.example .env
pnpm db:migrate        # Apply Drizzle migrations to PostgreSQL
pnpm dev               # Start web, mobile, and all microservices via Turborepo
pnpm test              # Run unit & integration tests (Vitest)
pnpm typecheck         # Typecheck all apps, services, and packages
```
