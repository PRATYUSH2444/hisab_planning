# Environment Variables, API Keys & Secrets

Copy `.env.example` to `.env` for local development. Never commit real secrets to Git.

---

## Complete Inventory

| Variable | Service / Provider | Required In | Purpose |
|---|---|---|---|
| `DATABASE_URL` | **Neon / Supabase (PostgreSQL)** | All DB services | Primary PostgreSQL connection string |
| `UPSTASH_REDIS_REST_URL` | **Upstash Redis** | `gateway`, `discovery-svc`, `auth-svc` | Caching (Places/Reviews), rate limiting, Pub/Sub |
| `UPSTASH_REDIS_REST_TOKEN` | **Upstash Redis** | `gateway`, `discovery-svc`, `auth-svc` | Auth token for Upstash REST |
| `QSTASH_TOKEN` | **Upstash QStash** | `trip-svc`, `ledger-svc`, `notify-svc` | Async event bus publishing & verification |
| `QSTASH_CURRENT_SIGNING_KEY` | **Upstash QStash** | `notify-svc` | Verify incoming queue webhook signatures |
| `QSTASH_NEXT_SIGNING_KEY` | **Upstash QStash** | `notify-svc` | Key rotation for QStash |
| `R2_ACCOUNT_ID` | **Cloudflare R2** | `ledger-svc`, `ai-svc` | S3-compatible endpoint for receipt/bill storage |
| `R2_ACCESS_KEY_ID` | **Cloudflare R2** | `ledger-svc`, `ai-svc` | R2 access key |
| `R2_SECRET_ACCESS_KEY` | **Cloudflare R2** | `ledger-svc`, `ai-svc` | R2 secret key |
| `R2_BUCKET` | **Cloudflare R2** | `ledger-svc`, `ai-svc` | Bucket name (e.g. `hisab-vault`) |
| `GOOGLE_CLIENT_ID` | **Google Cloud Auth** | `auth-svc`, `apps/web`, `apps/mobile` | Google Sign-In OAuth client ID |
| `APPLE_CLIENT_ID` | **Apple Developer** | `auth-svc`, `apps/mobile` | Sign in with Apple Service/Bundle ID |
| `APPLE_TEAM_ID` | **Apple Developer** | `auth-svc` | Apple 10-char Team ID |
| `APPLE_KEY_ID` | **Apple Developer** | `auth-svc` | Sign in with Apple Key ID |
| `APPLE_PRIVATE_KEY` | **Apple Developer** | `auth-svc` | `.p8` private key for Apple JWT verification |
| `RESEND_API_KEY` | **Resend** | `auth-svc`, `notify-svc` | Email OTP codes + notifications + daily digest |
| `EMAIL_FROM` | **Resend** | `auth-svc`, `notify-svc` | Sender address (e.g. `Hisab <hello@hisab.app>`) |
| `CLOUDFLARE_TURNSTILE_SECRET` | **Cloudflare Turnstile** | `gateway`, `auth-svc` | Bot protection on `/auth/email/start` |
| `GEMINI_API_KEY` | **Google AI Studio** | `ai-svc`, `discovery-svc` | AI Concierge, Review Summarizer, Vision OCR |
| `GOOGLE_PLACES_API_KEY` | **Google Maps Platform** | `discovery-svc` | Places Search (New), Details, Photos, Reviews |
| `RAZORPAY_KEY_ID` | **Razorpay** | `gateway`, Future Booking | Payment gateway key ID (Phase 6+ / Checkout) |
| `RAZORPAY_KEY_SECRET` | **Razorpay** | `gateway`, Future Booking | Payment gateway secret |
| `RAZORPAY_WEBHOOK_SECRET` | **Razorpay** | `gateway`, Future Booking | Webhook signature verification |
| `EXPO_ACCESS_TOKEN` | **Expo EAS** | `notify-svc` | Sending iOS/Android Push Notifications |
| `INTERNAL_SERVICE_SECRET` | **Internal** | All Services | Shared secret for service-to-service HTTP calls |
| `DEV_LOGIN` | **Local Only** | `auth-svc` | Set to `1` locally to return OTP `devCode` in JSON |
