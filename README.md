# FoundIt — one lost-and-found desk

FoundIt is a working prototype of a university lost-and-found desk. Staff log found items. Owners file one lost
report. The desk sees a ranked shortlist with the reason for every score, verifies ownership in person, and records
the handover. The only AI is optional photo auto-fill.

Public site: **https://foundit-i3bu5f.freebuff.site** (Sign in with Freebuff). The first account to sign in runs the
desk. Use the Demo data page to load or clear the demo rows.

Run:

```bash
npm install
npm run build
npx wrangler dev --ip 127.0.0.1 --port 8787   # API, sign-in, database
npm run dev                                    # UI at http://127.0.0.1:5173
```

## How the build meets the problem statement

| Requirement in the brief | Where it is built | Proof it is real |
| --- | --- | --- |
| One place for found items and lost reports | `src/foundit/staff.tsx`, `src/foundit/owner.tsx`, `server/worker.ts` | Tables `found_items`, `lost_reports`, `matches`, `handovers`, `audit_logs` in `server/schema.sql` |
| 60-second intake | Intake page, `Quick log` mode | One required field set; quick log creates a usable row. The Worker rejects bad rows with field errors |
| One photo fills category, colour, brand (only AI) | `POST /api/vision/autofill` | The route calls Google Gemini (or any OpenAI-compatible vision model). Without a key it returns `off` and the UI says "Auto-fill is off" |
| Ranked queue with the reason for every score | `src/foundit/matching.ts`, Candidates page | Weighted rules: text 30, colour 20, brand 20, time 15, zone 15. A different category or a found time before the loss never pairs. Two caps keep a weak pair low: fewer than 4 active signals caps at 74, two known and different brands cap at 49. The UI prints every signal and its points |
| A score is a shortlist, not proof | `Disclaimer` in `src/foundit/ui.tsx` | The sentence is rendered on the queue and on every case page; a unit test asserts the exact text |
| Private proof of ownership | Report form private details, `found_private_notes` | Private details appear only on the desk case page for the matching case. The public found list never returns them |
| Sensitive items stay private | `isSensitive()` in `src/foundit/types.ts` | ID, wallet and document categories get no photo, no public colour, and are never sent to the vision model |
| Closed case with a record | `transition()` in `src/foundit/workflow.ts` | `reported → in_review → ready_for_pickup → returned`, with an audit row and a handover row for each step |
| Dashboard numbers from real rows | `GET /api/dashboard` | One SQL query per number, over `found_items` and `handovers`, with `is_demo` split. `?includeDemo=1` adds demo rows and the page says so |
| Demo data stays separate | `POST /api/demo/seed`, `POST /api/demo/reset` | Demo rows carry `is_demo = 1`, the dashboard leaves them out unless asked, and reset deletes only `demo-` ids |
| Every button works | All screens | `npm run check:api` drives the real API through 80 checks; every visible action has a handler |

## Scores: what each part means

The total is a weighted sum of the five signals. A pair below 30 is not stored. 30–49 is "weak" and hidden behind a
toggle. 50–74 is "possible". 75 and above is "strong". The band only decides the order of the staff queue. It never
decides ownership. Staff check the item and the private proof in person.

## Roles

Exactly two: `owner` and `staff`. The first account to sign in becomes staff, so the desk can open. `STAFF_EMAILS`
overrides that. No user can change their own role. There is no admin screen, by design.

## Photo auto-fill and Google services

Photo auto-fill is optional. It is the only AI in the product and it fails soft.

- Google Gemini: set `GEMINI_API_KEY`. The default model is `gemini-2.5-flash` and the default endpoint is
  `https://generativelanguage.googleapis.com/v1beta/openai` (OpenAI-compatible).
- Any other OpenAI-compatible vision model: set `VISION_API_KEY`, `VISION_MODEL` and `VISION_BASE_URL`.
- No key: `visionEnabled` is false, the button is disabled, and the page says "Auto-fill is off".

Google ADK is not used. ADK builds multi-agent systems. FoundIt has one bounded vision call that fills three fields,
and the brief forbids calling rules "AI". A second agent layer would add a dependency and a claim the product cannot
prove. See `docs/LIMITATIONS.md`.

## Security

- Every `/api` route reads the role from the database. Owners cannot see found items, the queue, the dashboard, audit
  rows or another owner's report. The check runs on the server, not in the browser.
- Every write checks the request origin. Every SQL statement binds its values.
- Private proof lives in its own table. ID card, wallet and document photos are refused before any call.
- Photos are limited by type and by 5 MB size, and the row stores a SHA-256 hash.
- Every answer carries `x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: no-referrer`,
  `permissions-policy` and `cache-control: private, no-store`. HTML also carries a content security policy.
- There is no rate limit. A key holder could call auto-fill many times. This is listed in `docs/LIMITATIONS.md`.

## Accessibility

- Inline SVG icons on a 24px grid, so they stay sharp at every size and zoom level.
- A skip link, one `main` landmark, and `aria-current="page"` on the active nav item.
- Every field error is linked to its input with `aria-describedby` and `aria-invalid`.
- Errors use `role="alert"`, toasts use `aria-live="polite"`.
- Visible focus rings on links, buttons, tabs and inputs.
- Photos carry descriptive alt text; the avatar is decorative.
- Motion stops when the system asks for reduced motion.

## Checks

```bash
npm test           # unit and render tests: matching, workflow, UI semantics
npm run check:api  # 80 end-to-end API checks against real SQLite
npm run typecheck
npm run build
```

## Documents

- `docs/DATA-MODEL.md` — every table, every column and what it is for.
- `NOTES.md` — build notes and honest limits of this stack.
- `docs/TESTING.md` — what the checks cover.
- `docs/LIMITATIONS.md` — what is not built.
- `docs/DEMO.md` — the 5-minute demo script.
