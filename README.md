# typeform-amocrm-bridge

[![CI](https://github.com/Alex1Senpai/typeform-amocrm-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/Alex1Senpai/typeform-amocrm-bridge/actions/workflows/ci.yml)

Turns Typeform submissions into amoCRM leads, reliably.

A naive "webhook → create lead" handler makes a new lead on every delivery retry and every re-submission. Sales managers then merge duplicates by hand, and UTM data gets lost along the way. This service sits between the two: it verifies each webhook, recognises repeated deliveries and re-submissions, and keeps one lead per person with all answers, contact data and ad tracking fields filled in.

Built for a real client's admissions funnel. The client's schema (field ids, form refs, pipeline) was moved out of the code into a config file and replaced with example values.

## How it works

```mermaid
sequenceDiagram
    participant TF as Typeform
    participant B as Bridge (Express)
    participant DB as PostgreSQL
    participant AMO as amoCRM API v4

    TF->>B: POST /webhooks/typeform (raw body + Typeform-Signature)
    B->>B: Verify HMAC-SHA256, timing-safe compare
    B->>DB: Look up submission by response token, then by landing id
    alt event_id already processed
        B-->>TF: 200 OK (deduplicated, no CRM calls)
    else new submission or re-submission
        B->>AMO: Create lead, or reuse the existing one
        B->>AMO: Create or update contact, link it to the lead
        B->>AMO: Fill lead fields from the field map
        B->>AMO: Add a note with every answer
        B->>DB: Upsert submission (lead id, contact id, payload)
        B-->>TF: 200 OK
    end
```

## Design decisions

| Problem | Decision |
|---|---|
| Anyone can POST to a public webhook URL | HMAC-SHA256 over the **raw** request body, compared with `crypto.timingSafeEqual`. The body is read with `express.raw`, because re-serialised JSON would not match the signature. |
| Typeform retries deliveries | `response_token` is `UNIQUE` in Postgres; a repeated `event_id` returns `200` without touching the CRM. |
| People submit the form twice | The same `landing_id` (visitor session) updates the existing lead and contact instead of creating new ones. |
| amoCRM access tokens expire | On `401` the client refreshes via OAuth once and retries. Tokens live in Postgres, so they survive restarts and redeploys. |
| Every amoCRM account has different field ids | Mapping lives in `field-map.json`, validated at startup. Phone and email use amoCRM field codes (`PHONE`, `EMAIL`), which work in any account. |
| Debugging integrations in production | One JSON log line per step (`received`, `rejected`, `deduped`, `processed`, `error`) with event id, form id and lead id. |

## Run locally

Requires Node.js 20+ and Docker.

```bash
cp .env.example .env                       # fill in amoCRM and Typeform settings
cp field-map.example.json field-map.json   # put your amoCRM field ids in
docker compose up --build
```

The service listens on `:3000`. Point the Typeform webhook to `https://<your-host>/webhooks/typeform` and set the same secret in Typeform and in `TYPEFORM_WEBHOOK_SECRET`. For local testing, expose the port with a tunnel such as ngrok or cloudflared.

Without Docker:

```bash
npm install
npm run dev
```

## Configuration

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection string; `sslmode=require` enables TLS |
| `AMOCRM_BASE_URL` | yes | `https://<subdomain>.amocrm.ru` |
| `AMOCRM_PIPELINE_ID` | yes | Pipeline for new leads |
| `AMOCRM_INITIAL_STATUS_ID` | no | Stage for new leads; the pipeline's first stage if empty |
| `AMOCRM_ACCESS_TOKEN` | one of | Long-lived token |
| `AMOCRM_CLIENT_ID`, `AMOCRM_CLIENT_SECRET`, `AMOCRM_REDIRECT_URI`, `AMOCRM_REFRESH_TOKEN` | one of | OAuth integration with automatic refresh |
| `TYPEFORM_WEBHOOK_SECRET` | strongly recommended | Without it signatures are not checked and a warning is logged at startup |
| `FIELD_MAP_PATH` | no | Path to the field map; without it only the note and contact are filled |
| `PORT` | no | Default `3000` |

### Field map

```json
{
  "hidden":  { "utm_source": 100001 },
  "answers": [
    { "ref": "full_name",      "fieldId": 100101, "type": "text" },
    { "ref": "preferred_date", "fieldId": 100103, "type": "date" },
    { "ref": "plan", "fieldId": 100104, "type": "enum",
      "enum": { "business": 200002, "not sure": 200004 } }
  ]
}
```

- `hidden`: Typeform hidden field name → amoCRM lead field id.
- `answers`: question `ref` (or id) → lead field. `date` answers become full datetimes; `enum` matches the choice label to an option id, by prefix first and then by substring, ignoring case.

## Tests

```bash
npm test          # field mapping and signature verification (node:test)
npm run typecheck
npm run lint
```

## Known limitations

- **Processing is synchronous.** CRM calls happen inside the webhook request. If amoCRM is slow, Typeform times out and retries. Next step: store the event and acknowledge at once, then process from a queue with a worker (transactional outbox).
- **A partial failure can duplicate a lead.** If the lead is created but a later call fails, the submission row is not saved yet, so the retry creates a second lead. Fix: persist the lead id right after creation, before the remaining calls.
- **No client-side rate limiting.** amoCRM limits requests per second per account; bursts of submissions may hit `429`.

## Stack

TypeScript · Node.js · Express · PostgreSQL · amoCRM API v4 · Typeform Webhooks · Docker
