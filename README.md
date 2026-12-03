# Lead Management REST API

A backend REST API for a real estate team to capture, filter, inspect, and update inbound leads and their note history.

- **Production API URL:** `https://1-eta-nine-53.vercel.app`
- **Video explanation:** `https://drive.google.com/file/d/1MFZUDkbyfk_cIYGo_7-LJFZrWrL_8KQs/view?usp=sharing`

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

   _(If `service_role` lacks table privileges on a fresh project, grant `USAGE` on schema `public` and `ALL` on `public.leads` and `public.lead_notes` to `service_role`.)_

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

What should happen when the same person is submitted more than once?

- Set a condition such that only one active lead per phone number is allowed.
- Phone numbers that are in Canadian format are normalized to E.164 format.
- Duplicate active submissions return 409 Conflict.
- Once a lead is closed, the same phone number can be submitted again.

---

Which status changes make sense, and which shouldn’t be allowed?

- new -> contacted/closed_lost
- contacted -> qualified/closed_lost
- qualified -> closed_won/closed_lost
- closed_won -> no further changes
- closed_lost -> no further changes

---

What should the API return when the input is bad, the lead doesn’t exist, or the caller isn’t authorized?

- When input is bad -> Status 400 with appropriate error response
- When lead doesn’t exist -> Status 404 with appropriate error response
- When caller isn’t authorized -> Status 401 with appropriate error response (Unauthorized error)

---

How should the list endpoint behave when there are thousands of leads?

- The list endpoint uses cursor-based pagination which prevents loading all leads at once. A default page size of 20 and maximum of 100 leads per request are allowed.

---

## Testing

Automated tests are implemented using Vitest and pgTAP.

How to Run Tests

- Run application tests: npm test
- Run database tests: npx supabase test db (requires the local Supabase environment to be running).
- Run lint checks: npm run lint
- Verify production build: npm run build

Test Coverage

- Authentication: Missing or invalid API keys are rejected.
- Input validation: Tests for missing fields, invalid emails, phone numbers, sources, and negative budgets.
- Lead creation: Successful creation, duplicate leads, and database errors.
- Lead listing: Status and source filters, pagination, invalid cursors, and empty results.
- Retrieve lead: Existing leads, missing leads, invalid IDs, and associated notes.
- Update lead: Valid and invalid status transitions, adding notes, and invalid requests.
- Database rules: Duplicate prevention, status transitions, transaction atomicity, and security policies.
- Tests cover both successful requests and error scenarios, rather than only the happy path.

---

## Limitations & Future Improvements

- **Single shared API key**: No per-agent identity, scoped permissions, or key rotation.
- **No rate limiting or idempotency keys**: Repeated `POST` or `PATCH` calls rely on client behavior (beyond duplicate active-phone protection and same-status no-ops).
- **Basic observability**: Errors are logged via `console.error`; structured logging, tracing, and metrics are not yet wired.

---

## Things I would do differently if I had more time
- First thing is I would for sure divide the tasks further and simplify things. Something I noticed straight away when I was getting code generated by the LLM was that it was generating a lot of gibberish code. In many places there was too much unnecessary logic being added.
- I would also make the error responses better. Right now they are quite generic and not giving enough information.

## AI Usage
I used Gemini 4 Hydrogen for code generation, debugging, and suggestions. I also used GPT for getting feedback on the design of the API. 
Things it got wrong:
- The DB logic needed to be configured manually. Since there is security check using RLS in supabase, the LLM kept failing to hit the DB or do testing. I had to update the settings in the supabase dashboard.
- The production testing also kept failing. Even after providing the correct environment variables, the APIs and the tests were not being checked. I had to update permissions in Vercel to fix it.

## Tech Stack

Built with **Next.js**, **TypeScript**, **Zod**, **Supabase**, and **Vitest**.
