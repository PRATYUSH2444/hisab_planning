# Hisab — UI/UX & Design System Specification

Hisab preserves **Chukta's calm, warm, minimal, mobile-first aesthetic** while upgrading it with Dual-Mode ("Tap OR Talk") Trip Planning, Receipt OCR, and Smart Discovery.

---

## 1. Design Tokens (WCAG AA Compliant)

### Light Theme (Default Warm Canvas)
- `canvas`: `#F6F5F1`
- `surface`: `#FFFFFF`
- `line`: `#E7E5DF`
- `ink`: `#16152B`
- `muted`: `#6B6A7A`
- `brand-800`: `#2B2A7A` (Primary Deep Indigo)
- `saffron-400`: `#F4A93B` (Warm Accent)
- `owed-700`: `#0E7C70` (Teal — money coming to you)
- `owe-600`: `#C2412F` (Coral — money you owe)

### Dark Theme (Zero-Flash Obsidian)
- `canvas`: `#0F0E17`
- `surface`: `#181724`
- `line`: `#28263A`
- `ink`: `#F4F3FB`
- `muted`: `#9D99B2`
- `owed-700` / `owed-300`: `#2DD4BF`
- `owe-600` / `owe-300`: `#F87171`

### Typography & Icons
- **Fonts:** Self-hosted `Plus Jakarta Sans Variable` (Latin) + `Noto Sans Devanagari Variable` (Hindi, `line-height: 1.6`).
- **Tabular Numbers (`.num`):** `font-variant-numeric: tabular-nums` on all amounts, dates, and counters.
- **Icons:** Phosphor Icons (`@phosphor-icons/react` on Web, `phosphor-react-native` on Mobile).

---

## 2. Navigation Shell

- **Top Sticky Header:** Brand mark + **"Hisab"** (**"हिसाब"** in Hindi) + `LanguageToggle` (`EN | हि`).
- **4-Tab Bottom Bar:**
  1. `Home` — Overall net balance hero card ("You get back" / "You owe"), quick "Ask AI..." prompt bar, active trips list, collapsible settled trips.
  2. `Trips` — Active, Upcoming, and Settled trips + `+ New Trip` (with destination, dates, currency, budget).
  3. `Explore` — Direct manual discovery (Stays / Lunch & Dinner / Things to Do) with filters & Map/List toggle.
  4. `Account` — Inline name edit, `AvatarPicker` (4 emoji categories × 8 colors), default currency, `upi_id`, Light/Dark/System theme, 3 notification switches, Activity feed link, Sign out.
- **Floating Action Pill:** Quick menu for **`+ Add Expense`** (including **Snap Receipt OCR**), **`✨ Ask AI`**, or **`Settle Up`**.

---

## 3. Core Screen & Card Specs

### A. Inside a Trip (`/trips/:id`)
4-segment pill bar at the top:
1. **`Plan`:** Day 1, Day 2... visual timeline. Tap `+ Add Stop` manually or `✨ Optimize Day` with AI. Each stop has 1-tap **Navigate** (Google/Apple Maps) and **Call** (`tel:`).
2. **`AI Chat`:** Trip-aware streaming chat. Renders inline interactive cards (`PlaceCard`, `ItineraryProposalCard`, `ExpenseConfirmCard`)—never walls of plain text.
3. **`Expenses`:** Trip Budget progress bar + monthly grouped expenses (`DateStack` + `CategoryIcon`) + Settlements.
4. **`Balances`:** Live **Simplify debts** toggle + transfer cards + 1-tap **Settle Up** (with **`upi://pay` button & QR code**).

### B. `PlaceCard` (Shared by `Explore` Tab & `AI Chat`)
Every stay, restaurant, or attraction renders this exact card:
- Photo + Category badge + **Rating (`4.6★ · 1.2k reviews`)**
- **Price / Tier** (`₹2,500–₹3,500/night` or `₹600 for two`)
- **AI Review Summary:** 2–3 green `Pros` bullets + 1–2 amber `Watch out` bullets
- **1-Click Action Row:** `[ 📞 Call ]` · `[ 📍 Maps ]` · `[ + Add to Plan ]` · `[ ₹ Log Expense ]`

### C. Receipt OCR Itemized Split Flow
- Snap/upload bill → shows extracted **Merchant, Date, Items, Tax, Total**.
- Tap any line item → select member chips who shared it → live per-person totals update automatically → 1-tap **Save Expense**.

---

## 4. Bilingual i18n Rules (`packages/i18n`)
- Auto-detect browser/device language on first visit (`hi` if Hindi, else `en`), persist on device and `users.lang`.
- Use the `actorYou` / `actorOther` pattern for Hindi activity sentences so the `"ने"` postposition attaches grammatically.
