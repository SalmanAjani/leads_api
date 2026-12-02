# Lead Management REST API

A backend REST API for a real estate team to capture, filter, inspect, and update inbound leads and their note history. Built with **Next.js (App Router)**, **TypeScript**, **Zod**, **libphonenumber-js**, **Supabase (PostgreSQL)**, and **Vitest**.

- **Production API URL:** `https://1-eta-nine-53.vercel.app`
- **Repository:** `https://github.com/SalmanAjani/leads_api`

---

## Local Setup & Running

### Prerequisites
- Node.js 20+ and `npm`
- A Supabase project (and Docker Desktop if running local Supabase DB tests)

### Installation & Configuration
1. Install dependencies:
   ```bash
   npm install
   ```
2. Create `.env.local` from `.env.example` (never commit `.env.local`):
   ```env
   SUPABASE_URL=https://your-project-ref.supabase.co
   SUPABASE_SECRET_KEY=your-supabase-secret-key
   API_KEY=your-api-key
   ```
   `SUPABASE_URL` must be the base project origin (without `/rest/v1/`). `API_KEY` must be a separate secret from `SUPABASE_SECRET_KEY`.

3. Apply database migrations to your linked Supabase project:
   ```bash
   npx supabase login
   npx supabase link --project-ref <your-project-ref>
   npx supabase db push
   ```
   *(If `service_role` lacks table privileges on a fresh project, grant `USAGE` on schema `public` and `ALL` on `public.leads` and `public.lead_notes` to `service_role`.)*

4. Start the development server:
   ```bash
   npm run dev
   ```

### Scripts
- `npm test` — Run all Vitest unit and mocked endpoint tests (`vitest run`).
- `npm run test:watch` — Run Vitest in watch mode.
- `npm run lint` — Run ESLint (`eslint`).
- `npm run build` — Run TypeScript type-checking and Next.js production build.
- `npm run test:db` — Run pgTAP SQL tests against a running local Supabase stack (`supabase test db`).

---

## API Endpoints

All endpoints require the `x-api-key: <your-api-key>` header. Replace `https://1-eta-nine-53.vercel.app` with `http://localhost:3000` when testing locally.

### 1. Create Lead — `POST /api/leads`
Creates a lead with server-generated `id`, `status: "new"`, `created_at`, and `updated_at`.

**Request:**
```bash
curl -X POST https://1-eta-nine-53.vercel.app/api/leads \
  -H "Content-Type: application/json" \
  -H "x-api-key: <your-api-key>" \
  -d '{
    "name": "John Smith",
    "phone": "(416) 555-0123",
    "email": "john@example.com",
    "source": "website",
    "budget": 750000,
    "looking_for": "3-bedroom detached house"
  }'
```
**Response (`201 Created`):**
```json
{
  "data": {
    "id": "11111111-1111-4111-8111-111111111111",
    "name": "John Smith",
    "phone": "+14165550123",
    "email": "john@example.com",
    "source": "website",
    "budget": 750000,
    "looking_for": "3-bedroom detached house",
    "status": "new",
    "created_at": "2026-12-02T12:00:00.000Z",
    "updated_at": "2026-12-02T12:00:00.000Z"
  }
}
```

### 2. List Leads — `GET /api/leads`
Lists leads ordered by `created_at DESC, id DESC` with optional `status`, `source`, `limit` (`1–100`, default `20`), and `cursor` query parameters.

**Request:**
```bash
curl "https://1-eta-nine-53.vercel.app/api/leads?status=new&source=website&limit=20" \
  -H "x-api-key: <your-api-key>"
```
**Response (`200 OK`):**
```json
{
  "data": [],
  "pagination": {
    "limit": 20,
    "nextCursor": null
  }
}
```

### 3. Get Lead Details — `GET /api/leads/:id`
Returns a single lead and its `notes` ordered by `created_at DESC, id DESC`.

**Request:**
```bash
curl https://1-eta-nine-53.vercel.app/api/leads/11111111-1111-4111-8111-111111111111 \
  -H "x-api-key: <your-api-key>"
```
**Response (`200 OK`):**
```json
{
  "data": {
    "id": "11111111-1111-4111-8111-111111111111",
    "name": "John Smith",
    "phone": "+14165550123",
    "status": "new",
    "notes": []
  }
}
```

### 4. Update Lead Status / Append Note — `PATCH /api/leads/:id`
Accepts `status`, `note` (trimmed, 1–2,000 chars), or both, executed atomically via the `public.update_lead_with_note` PostgreSQL RPC.

**Request:**
```bash
curl -X PATCH https://1-eta-nine-53.vercel.app/api/leads/11111111-1111-4111-8111-111111111111 \
  -H "Content-Type: application/json" \
  -H "x-api-key: <your-api-key>" \
  -d '{
    "status": "contacted",
    "note": "Left voicemail; scheduling showing."
  }'
```
**Response (`200 OK`):**
```json
{
  "data": {
    "id": "11111111-1111-4111-8111-111111111111",
    "status": "contacted",
    "note": {
      "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "lead_id": "11111111-1111-4111-8111-111111111111",
      "content": "Left voicemail; scheduling showing.",
      "created_at": "2026-12-02T13:00:00.000Z"
    }
  }
}
```

---

## Key Design Decisions

- **Duplicate Leads**: Phone numbers are validated as Canadian (`CA`) and normalized to E.164 (e.g., `+14165550123`) using `libphonenumber-js`. A PostgreSQL partial unique index (`leads_active_phone_unique_idx` on `leads(phone) WHERE status NOT IN ('closed_won', 'closed_lost')`) enforces one active lead per phone number atomically—even under concurrent requests—returning `409 Conflict` on violation (`23505`). Once a lead is `closed_won` or `closed_lost`, a new lead with the same phone number can be created.
- **Status Transitions**: Allowed transitions are `new → contacted | closed_lost`, `contacted → qualified | closed_lost`, and `qualified → closed_won | closed_lost`. `closed_won` and `closed_lost` are terminal. Repeating the lead's current status succeeds as a no-op (`200`). Invalid transitions are rejected with `422`. Combined status + note updates run in a single transaction inside `public.update_lead_with_note` with `FOR UPDATE` row locking and the `leads_set_updated_at` trigger.
- **Errors & Authorization**: `lib/auth.ts` validates `x-api-key` against `API_KEY` using SHA-256 + `crypto.timingSafeEqual`. Both `lib/auth.ts` and `lib/supabase/admin.ts` use `import "server-only"`. RLS is enabled on both tables with no public policies, and `update_lead_with_note` execute privileges are restricted to `service_role`. Status codes: `400` (malformed JSON / invalid UUID), `401` (missing/invalid API key), `404` (lead not found), `409` (duplicate active phone), `422` (validation error or invalid transition), `500` (generic server/config error without leaking internals).
- **Pagination**: `GET /api/leads` applies `status` and `source` filters in PostgreSQL, orders by `created_at DESC, id DESC`, defaults to `limit=20` (max `100`), fetches `limit + 1` rows, and encodes the last returned row's `{ created_at, id }` into an opaque base64url `nextCursor` (validated with Zod before querying). Clients pass `?cursor=<nextCursor>` to fetch subsequent pages.

---

## Testing

- **Unit & Mocked Endpoint Tests (`npm test`)**: **7 test files, 126 tests passing** (Vitest, Node environment, `getSupabaseAdmin` mocked—no live Supabase connection required). Covers `requireApiKey`, Zod schemas, Canadian phone normalization, status-transition rules, and all four route handlers (auth, validation, pagination with timestamp ties, `23505` duplicates, RPC error mapping, and `500` error sanitization).
- **Database Tests (`npm run test:db`)**: **20 pgTAP assertions** in `supabase/tests/database/01_leads_schema_and_rules.test.sql` covering the partial unique index, `update_lead_with_note` transitions and rollback atomicity, RLS, and function privileges. *Note: These SQL tests have not yet been executed against a live PostgreSQL instance because `npx supabase start` failed locally on Docker image pull (`postgrest:v17.1` not found).*

---

## Limitations & Future Improvements

- **Single shared API key**: No per-agent identity, scoped permissions, or key rotation.
- **No rate limiting or idempotency keys**: Repeated `POST` or `PATCH` calls rely on client behavior (beyond duplicate active-phone protection and same-status no-ops).
- **Basic observability**: Errors are logged via `console.error`; structured logging, tracing, and metrics are not yet wired.
- **Unverified live DB test run**: `npm run test:db` and multi-connection concurrency stress tests remain to be executed against a running local PostgreSQL/Supabase instance.

---

## AI Usage Disclosure

AI assistance was used for project scaffolding, SQL migration and RPC authoring, route handler implementation, debugging, and generating the Vitest and pgTAP test suites.

**Where AI got something wrong:**
1. **Migration naming & `service_role` privileges**: The initial migration was named `001_create_leads.sql`, which did not follow Supabase CLI's required `YYYYMMDDHHMMSS_name.sql` format and had to be renamed to `20261201172700_create_leads.sql`. That migration also enabled RLS without explicit `GRANT` statements for `service_role`, which surfaced as a `42501: permission denied for table leads` runtime error on `POST /api/leads` and was fixed by granting schema usage and table privileges to `service_role`.
2. **Vitest peer dependency**: Installing `vitest` without a version constraint pulled `vitest@5.1.2`, which failed `npm install` with an `ERESOLVE` conflict against `@types/node@^20`; this was corrected by pinning `vitest@^4`.
