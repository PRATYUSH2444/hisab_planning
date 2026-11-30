# Hisab — PostgreSQL & Drizzle ORM Schema

**Rules:**
- All primary keys (`id`) are 128-bit URL-safe random base64url strings (`text`).
- All timestamps (`created_at`, `updated_at`, `expires_at`, `deleted_at`) are Unix milliseconds (`bigint`).
- All calendar dates are `YYYY-MM-DD` (`text`).
- All monetary amounts are **integers in minor units** (`bigint` or `integer` — never `float`/`numeric`).

---

## Tables (`packages/db/src/schema.ts`)

### 1. `users`
| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `text` | PK | |
| `email` | `text` | NOT NULL, UNIQUE | Lowercased |
| `name` | `text` | NOT NULL | Max 80 chars |
| `google_sub` | `text` | UNIQUE | Nullable |
| `apple_sub` | `text` | UNIQUE | Nullable (iOS Sign-In) |
| `avatar` | `text` | Nullable | `emoji:hexColor` (e.g. `🦊:#4c1d95`) |
| `lang` | `text` | NOT NULL, DEFAULT `'en'` | `'en'` or `'hi'` |
| `currency` | `text` | NOT NULL, DEFAULT `'INR'` | ISO 4217 |
| `upi_id` | `text` | Nullable | For receiving `upi://pay` settlements |
| `push_token` | `text` | Nullable | Expo Push Token |
| `notify_group` | `boolean` | NOT NULL, DEFAULT `true` | |
| `notify_expense` | `boolean` | NOT NULL, DEFAULT `true` | |
| `notify_payment` | `boolean` | NOT NULL, DEFAULT `true` | |
| `created_at` | `bigint` | NOT NULL | |

### 2. `sessions`
| Column | Type | Constraints |
|---|---|---|
| `id` | `text` | PK (SHA-256 of cookie/bearer token) |
| `user_id` | `text` | NOT NULL, FK → `users.id` (Indexed) |
| `expires_at` | `bigint` | NOT NULL |
| `created_at` | `bigint` | NOT NULL |

### 3. `email_otps`
| Column | Type | Constraints |
|---|---|---|
| `email` | `text` | PK |
| `code_hash` | `text` | NOT NULL (SHA-256 of `email:code`) |
| `expires_at` | `bigint` | NOT NULL |
| `attempts` | `integer` | NOT NULL, DEFAULT `0` |
| `sent_at` | `bigint` | NOT NULL |

### 4. `trips` (Upgraded `groups`)
| Column | Type | Constraints |
|---|---|---|
| `id` | `text` | PK |
| `name` | `text` | NOT NULL (Max 60 chars) |
| `type` | `text` | NOT NULL, DEFAULT `'trip'` (`'trip'`, `'home'`, `'couple'`, `'other'`) |
| `destination` | `text` | Nullable |
| `currency` | `text` | NOT NULL, DEFAULT `'INR'` |
| `budget_minor` | `bigint` | Nullable (Optional trip budget target) |
| `simplify` | `boolean` | NOT NULL, DEFAULT `true` |
| `invite_token` | `text` | NOT NULL, UNIQUE |
| `start_date` | `text` | Nullable (`YYYY-MM-DD`) |
| `end_date` | `text` | Nullable (`YYYY-MM-DD`) |
| `created_by` | `text` | NOT NULL, FK → `users.id` |
| `created_at` | `bigint` | NOT NULL |
| `deleted_at` | `bigint` | Nullable (Soft delete) |

### 5. `trip_members` (Seats)
| Column | Type | Constraints |
|---|---|---|
| `id` | `text` | PK |
| `trip_id` | `text` | NOT NULL, FK → `trips.id` (Indexed) |
| `user_id` | `text` | Nullable, FK → `users.id` (Unique partial index `(trip_id, user_id) WHERE user_id IS NOT NULL`) |
| `name` | `text` | NOT NULL |
| `email` | `text` | Nullable (Partial index on `email WHERE user_id IS NULL`) |
| `created_at` | `bigint` | NOT NULL |

### 6. `itinerary_items`
| Column | Type | Constraints |
|---|---|---|
| `id` | `text` | PK |
| `trip_id` | `text` | NOT NULL, FK → `trips.id` (Indexed `(trip_id, day_number, sort_order)`) |
| `day_number` | `integer` | NOT NULL |
| `sort_order` | `integer` | NOT NULL |
| `type` | `text` | NOT NULL (`'stay'`, `'food'`, `'explore'`, `'transit'`) |
| `title` | `text` | NOT NULL |
| `place_id` | `text` | Nullable (Google Place ID) |
| `address` | `text` | Nullable |
| `lat` | `double precision` | Nullable (GPS coordinates) |
| `lng` | `double precision` | Nullable |
| `phone` | `text` | Nullable |
| `price_estimate` | `text` | Nullable |
| `rating` | `real` | Nullable |
| `notes` | `text` | Nullable |
| `start_time` | `text` | Nullable (`HH:MM`) |
| `created_by` | `text` | NOT NULL, FK → `users.id` |
| `created_at` | `bigint` | NOT NULL |

### 7. `expenses`
| Column | Type | Constraints |
|---|---|---|
| `id` | `text` | PK |
| `trip_id` | `text` | NOT NULL, FK → `trips.id` (Indexed) |
| `description` | `text` | NOT NULL (Max 120 chars) |
| `category` | `text` | NOT NULL, DEFAULT `'general'` (10 fixed categories) |
| `currency` | `text` | NOT NULL |
| `amount` | `bigint` | NOT NULL (Integer minor units > 0) |
| `date` | `text` | NOT NULL (`YYYY-MM-DD`) |
| `split_mode` | `text` | NOT NULL (`'equal'`, `'exact'`, `'percent'`, `'shares'`) |
| `split_inputs` | `jsonb` | Nullable (`Record<memberId, number>`) |
| `receipt_key` | `text` | Nullable (Cloudflare R2 object key) |
| `created_by` | `text` | NOT NULL, FK → `users.id` |
| `created_at` | `bigint` | NOT NULL |
| `updated_at` | `bigint` | NOT NULL |
| `deleted_at` | `bigint` | Nullable (Soft delete) |

### 8. `expense_shares`
| Column | Type | Constraints |
|---|---|---|
| `expense_id` | `text` | FK → `expenses.id` (Composite PK `(expense_id, member_id)`) |
| `member_id` | `text` | FK → `trip_members.id` (Indexed) |
| `paid` | `bigint` | NOT NULL, DEFAULT `0` |
| `owed` | `bigint` | NOT NULL, DEFAULT `0` |

### 9. `settlements`
| Column | Type | Constraints |
|---|---|---|
| `id` | `text` | PK |
| `trip_id` | `text` | NOT NULL, FK → `trips.id` (Indexed) |
| `currency` | `text` | NOT NULL |
| `from_member` | `text` | NOT NULL, FK → `trip_members.id` |
| `to_member` | `text` | NOT NULL, FK → `trip_members.id` |
| `amount` | `bigint` | NOT NULL |
| `date` | `text` | NOT NULL (`YYYY-MM-DD`) |
| `method` | `text` | NOT NULL, DEFAULT `'upi'` (`'cash'`, `'upi'`, `'bank'`, `'other'`) |
| `note` | `text` | Nullable (Max 200 chars) |
| `created_by` | `text` | NOT NULL, FK → `users.id` |
| `created_at` | `bigint` | NOT NULL |
| `deleted_at` | `bigint` | Nullable (Soft delete) |

### 10. `activity`
| Column | Type | Constraints |
|---|---|---|
| `id` | `text` | PK |
| `trip_id` | `text` | NOT NULL, FK → `trips.id` (Indexed `(trip_id, created_at DESC)`) |
| `actor_id` | `text` | NOT NULL, FK → `users.id` |
| `type` | `text` | NOT NULL |
| `data` | `jsonb` | NOT NULL (Event snapshot) |
| `created_at` | `bigint` | NOT NULL |

### 11. `email_outbox` & `email_daily`
- **`email_outbox`**: `id` PK, `user_id` FK, `activity_id` FK, `created_at` (`bigint`), `sent_at` (`bigint`, nullable).
- **`email_daily`**: `day` PK (`YYYY-MM-DD` UTC), `count` (`integer`).
