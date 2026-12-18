# Smoke Tracker – API (backend)

Node + Express + TypeScript + MongoDB (Mongoose) REST API for a personal cigarette tracker: purchases, smoking log,
FIFO inventory, analytics, expenses, goals and exports. The web app lives in its own repo: **cigarette-tracker-frontend**.

## Quick start

```bash
npm install
cp .env.example .env     # then leave MONGODB_URI empty for local dev (see below)
npm run dev              # http://localhost:4000/api
```

With no `MONGODB_URI`, the API starts a persistent local MongoDB replica set (`mongodb-memory-server`, data in `.data/`).
The first start downloads a `mongod` binary (~100 MB, once) and loads **demo data** into the empty database:
**demo@example.com / password123**.

### Using a real MongoDB
Transactions need a **replica set**:
```bash
docker compose up -d mongo
# .env: MONGODB_URI=mongodb://localhost:27017/cigarette-tracker?replicaSet=rs0&directConnection=true
npm run seed             # optional demo data
npm run dev
```
Atlas works too. On a standalone `mongod` the app runs but logs that transactions are disabled.

## Scripts
| Command | Purpose |
| --- | --- |
| `npm run dev` | API with hot reload (tsx watch) |
| `npm run build` / `npm start` | compile to `dist/` / run compiled server |
| `npm test` | unit + integration tests (Vitest + Supertest, in-memory replica set) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run seed` | load demo data (requires `MONGODB_URI`) |

## Environment (`.env`)
| Var | Default | Notes |
| --- | --- | --- |
| `PORT` | 4000 | |
| `MONGODB_URI` | empty | empty = built-in local replica set (dev only) |
| `JWT_SECRET` | dev value | **change in production** |
| `JWT_EXPIRES_IN` | 30d | |
| `CORS_ORIGIN` | http://localhost:5173 | comma-separated list of allowed web-app origins |

## How it works
* **Money** is integer paise everywhere; batch costs use cumulative rounding so a fully smoked batch sums exactly to what was paid.
* **FIFO** (`src/services/fifo.ts`, `inventoryService.ts`): each purchase is a batch; every smoking entry stores `batchAllocations`. After any purchase/smoking create, the affected brand is re-allocated chronologically inside one transaction. An entry can only draw from batches bought at or before its timestamp. Stock is per brand and never negative.
  * **Append-only ledger:** purchases and smoking entries can never be edited or deleted by anyone. `PUT/PATCH/DELETE` on them returns **405 `IMMUTABLE`**. Mistakes are corrected with a new entry (e.g. `POST /inventory/adjustment`).
  * Smoking beyond stock needs an explicit opt-in (per entry or user setting) → recorded as *untracked* (zero cost), absorbed automatically if a back-dated purchase is added later.
  * Writes are serialised per user (in-process mutex) + transaction; 25 parallel quick-logs can't overdraw stock (tested). Multiple API instances would need a distributed lock.
* **Timezones:** events are UTC instants; day/hour bucketing uses the user's *current* timezone at read time, so changing it never moves recorded events. Weeks start Monday.
* **Actual spend vs consumption cost:** purchases (what was paid) vs FIFO cost of what was smoked. Projections are estimates (last 30 days pace × recent cost).

## API
Responses: `{ success: true, data }` or `{ success: false, error: { code, message, details? } }`. All routes except `/api/auth/*` and `/api/health` need `Authorization: Bearer <jwt>`. Lists support `page`, `limit`, `sortBy`, `order`, `from`/`to` (`YYYY-MM-DD` in the user's timezone).

| Area | Endpoints |
| --- | --- |
| Auth / settings | `POST /auth/register`, `POST /auth/login`, `GET /auth/me`, `GET/PUT /settings` |
| Dashboard | `GET /dashboard/overview`, `/consumption`, `/expenses`, `/time-distribution`, `/trends` |
| Brands | `POST/GET /brands`, `GET/PUT/DELETE /brands/:id` (brand with history is archived, not deleted) |
| Purchases | `POST/GET /purchases`, `GET /purchases/:id` (read-only), `POST /purchases/preview` |
| Smoking | `POST/GET /smoking`, `GET /smoking/:id` (read-only) (create returns `{ log, alerts }`) |
| Inventory | `GET /inventory/summary`, `/by-brand`, `/batches`, `POST /inventory/adjustment` |
| Analytics | `GET /analytics/daily`, `/weekly`, `/monthly`, `/hourly`, `/calendar?month=YYYY-MM`, `/records` |
| Expenses | `GET /expenses/summary`, `/monthly`, `/projections` |
| Goals | `POST/GET /goals`, `PUT/DELETE /goals/:id` |
| Family | `GET/POST/PUT /family`, `POST /family/join`, `POST /family/leave`, `POST /family/invite/regenerate`, `DELETE /family/members/:id` |
| Export | `GET /export/:dataset?format=csv\|xlsx\|json` (`purchases`, `smoking`, `inventory`, `expenses`, `all`) |

Error codes: `VALIDATION_ERROR` 400, `UNAUTHORIZED` 401, `NOT_FOUND` 404, `INSUFFICIENT_STOCK` 409, `BRAND_IN_USE` 409, `EMAIL_TAKEN` 409.

## Family sharing
Users can form a family (max 10 members). The owner shares an **invite code**; anyone who joins can **view everything** of every
other member - **read-only**. A member sends `X-View-As: <memberId>` on any `GET` to read that member's data (dashboard, history,
purchases, inventory, analytics, expenses, goals, exports); any non-GET request while viewing someone else is refused with
`403 READ_ONLY`, and viewing a non-member is `403 FORBIDDEN`. Leaving or being removed ends access immediately in both directions.
Only the owner sees/rotates the code; if the owner leaves, ownership passes to the longest-standing member; the last member
leaving dissolves the family. Wrong codes are rate-limited (10 per hour per user, in memory).

**Together** (`POST /smoking` with `together: true, partnerId`, one cigarette at a time) is the one write that touches another member's
data. In a single transaction: the logger gets one log (1 smoked, `sharedQuantity: 1`) that draws **2** cigarettes from their own stock
(FIFO, so their consumption cost covers both); the partner gets a free 1-cigarette `ADJUSTMENT` batch (no expense) in the same brand
(created if missing) plus their own log of it. If the logger lacks stock the whole thing fails with `409 INSUFFICIENT_STOCK` and nothing is written.

## Data model
User · Brand · Purchase (`kind` PURCHASE/ADJUSTMENT, derived `remainingQuantity`) · SmokingLog (`batchAllocations[]`, `untrackedQuantity`, `totalCost`) · Goal · InventoryTransaction (audit ledger). Compound indexes on `(userId, purchaseDate)`, `(userId, smokingDateTime)`, `(userId, brandId, …)`.

## Security
bcrypt passwords, JWT auth, every query scoped by `userId` (cross-user → 404), Zod validation, Helmet + CORS, CSV formula-injection guard. Set a strong `JWT_SECRET` before deploying.

## Limitations
Inventory adjustments only add stock; single-process write lock.
