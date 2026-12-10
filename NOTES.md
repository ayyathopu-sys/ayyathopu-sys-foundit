# FoundIt — build notes

FoundIt is a lost-and-found desk for one place. Staff log found items. Owners file one report. The app ranks likely
pairs for staff. Staff verify ownership in person and record the handover.

## Stack, and one honest difference

The build prompts ask for Next.js + Supabase. This folder already runs a working stack: Vite + React + TypeScript, a
Cloudflare Worker and a D1 (SQLite) database, with Freebuff sign-in. No Supabase project or keys were connected, so
FoundIt is built on that working stack instead. Every other rule in the product is kept:

- All secrets stay in the Worker. The browser never sees a key.
- Access rules are enforced on the server for every request. D1 has no Row Level Security, so the same rules are
  written as explicit server checks. `public_found_items` is the narrow `/api/public/found` query.
- All numbers on the desk dashboard are one SQL query over stored rows.
- Demo rows carry `is_demo = 1`. The dashboard hides them unless you tick "Include demo data", and reset deletes only
  rows whose id starts with `demo-`.

## Run it

```bash
npm install
npm run build          # typecheck, build the UI, bundle the Worker
npx wrangler dev --ip 127.0.0.1 --port 8787   # API, auth, database
npm run dev            # UI on http://127.0.0.1:5173 (proxies /api and /auth to 8787)
```

Open http://127.0.0.1:5173. The first account that signs in becomes **staff**, so the desk can open. After that new
accounts are owners. To control this, set `STAFF_EMAILS` (comma separated emails) in `wrangler.jsonc` vars or with
`wrangler secret put`. A user can never change their own role in the app.

The Worker dev server serves the bundled `worker.js`. After you change a file in `server/`, run `npm run build:worker`
(or `npm run build`) before you test the API again.

## Optional photo auto-fill

The only AI feature. Server-side route `POST /api/vision/autofill` calls one vision model and returns four suggested
fields. Without a key the UI says "Auto-fill is off". Photos in the id_card, wallet and document categories are never
sent to it.

- Set `GEMINI_API_KEY` to use Google Gemini. The default model is `gemini-2.5-flash` on Google's OpenAI-compatible
  endpoint (`https://generativelanguage.googleapis.com/v1beta/openai`).
- Or set `VISION_API_KEY`, `VISION_MODEL` and `VISION_BASE_URL` for any other OpenAI-compatible model.

Google ADK is not used on purpose. ADK is a framework for multi-agent systems. FoundIt makes one bounded vision call,
and the brief says the only AI is photo auto-fill and that rules must never be called AI. An agent layer would add a
dependency and a claim the product cannot show. The prompt is also small: fill category, colour, brand and one line.

## Decisions made in this build

- One venue, all data in D1. `/staff/demo` loads and removes labelled demo rows.
- Photos are stored in D1 as base64 after the browser resizes them. The server also checks type and the 5 MB limit, and
  stores a SHA-256 hash. There is no separate object store in this stack, and no EXIF stripping step (the browser
  re-encodes the image through a canvas first).
- Matches below 30 are not stored. Weak (30–49) rows are behind a toggle. A reviewed match is never overwritten.
- Closing a lost report dismisses its unreviewed candidates. Open cases keep their state.
- The public found list needs a signed-in account (owner or staff). It shows category, zone, found date, and colour only
  when the category is not an ID card, wallet or document.
- Audit rows are insert-only. No API route updates or deletes them.
- There is no finder account: staff log every found item. No admin screen.
- Intake stopwatch: not measured. Sign-in could not be completed in this build environment, so the timed run in the
  demo script is still for you to do.

## Checks

```bash
npm test           # unit, render and icon tests
npm run check:api  # 80 end-to-end API checks, with the demo seed
npm run typecheck
npm run build
```

`check:api` runs the real Worker handler against a real SQLite database. Sign-in is the only stub. See
`docs/TESTING.md` for the output.
