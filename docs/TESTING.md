# Testing

Only what was run is written here.

## 1. Unit, render and accessibility tests

Command: `npm test` (vitest)

```
✓ src/foundit/workflow.test.ts (8 tests)
✓ src/foundit/matching.test.ts (12 tests)
✓ src/foundit/rules.test.ts (16 tests)
✓ src/foundit/ui.test.tsx (9 tests)
✓ src/foundit/screens.test.tsx (9 tests)
✓ src/foundit/a11y.test.tsx (1 test, axe-core in jsdom)

Test Files  6 passed (6)
Tests       55 passed (55)
```

The axe test renders a full page of the real components and fails on any axe rule violation, except `color-contrast`,
because jsdom has no layout to measure it.

The render tests use `renderToStaticMarkup`, so they run with no browser and no extra dependency. They check that:

- a field error and a field hint are linked to their input with `aria-describedby`, and the error sets `aria-invalid`;
- the error uses `role="alert"`;
- every status shows a human label, not a raw code;
- a score carries an `aria-label` that reads the number;
- the disclaimer sentence is exact;
- every icon is an inline SVG with `viewBox="0 0 24 24"`, `stroke="currentColor"` and `aria-hidden`, and none is an
  image or an emoji character.

One test first failed: I expected two active signals where the engine counted three (the titles matched too). I
corrected the test expectation, not the engine.

## 2. End-to-end API check with demo data

Command: `npm run check:api`

It calls the real Worker handler (`handleApi`) against a real SQLite database through a small D1 adapter. Only sign-in
is stubbed at the boundary: the script says which user is calling, so the server's role, ownership and privacy checks
run unchanged. It seeds demo data through `POST /api/demo/seed`.

Result:

```
80 passed, 0 failed, 80 checks
```

Covered:

- Roles: first account is staff, later accounts owner; a user cannot give themselves the staff role.
- Owner is refused found items, the queue, the dashboard, audit rows, demos, and another owner's report (read and edit).
- Anonymous callers are refused.
- Demo seed loads 6 items and 3 reports; a second run does not duplicate rows.
- Ranking: the Lenovo pair scores 100 (strong); the HP report tops out at 49 (weak, brand cap); no pair under 30 is
  stored; no duplicate pairs.
- Public found list: no title, brand, photo, description or storage location; no colour for wallet / ID / document;
  date only; storage items only.
- Photos: owner gets 403; a photo on an ID card is refused with the "Do not photograph" message; a GIF is refused; a
  photo over 5 MB is refused.
- Quick log with 4 fields creates a row with the next ref code; staff filters find it.
- Owner report validation returns per-field errors; consent is required.
- Full case flow: candidate → in_review → verified → ready_for_pickup → returned. Each step moves the item and report
  status, writes an audit row, and blocks illegal moves and a second active claim.
- Owner message contains the ref code, category and desk only: no brand, colour, description or photo.
- Handover stores exactly: id, match_id, handed_by, handed_to_name, id_checked, handed_at, notes. No ID number.
- Dashboard: real rows only by default; demo rows with the toggle; return rate 14.3%; median hours is a number.
- Demo reset removes demo rows only; real rows and dashboard numbers stay.
- Every API answer carries `nosniff`, `DENY`, `no-referrer` and `no-store` (check 80).
- Auto-fill answers "off" when the server has no key (check 79), and returns 429 after 10 calls in a minute (check 78).

### A real bug found and fixed

The dashboard's median-hours query built `WHERE fi.1 = 1` when demo rows were included. SQLite rejected it with
`near ".1": syntax error`. Fixed to `WHERE 1 = 1` / `fi.is_demo = 0`. The check now passes.

## 3. Demo ranking, computed directly

Same data the seed loads, scored by `lib` matching:

| Pair | Score | Band | Note |
|---|---|---|---|
| Lenovo lost vs Lenovo found (Library) | 100 | strong | 5 signals |
| HP lost vs Lenovo found | 49 | weak | brand cap |
| Lenovo lost vs Dell found | 48 | weak | brand cap |
| HP lost vs Dell found | 49 | weak | brand and zone differ |
| Earbuds lost vs any found item | — | excluded | no accessories in storage |
| Wallet found vs laptop reports | — | excluded | different category |

## 4. Accessibility and icon pass

Checked by reading the code and by the render tests above:

- Inline SVG icons replace the emoji nav icons. Emoji depend on a colour font and look soft at large sizes.
- Skip link to `#main`; one `main` landmark with `tabIndex={-1}`.
- `aria-current="page"` on the active sidebar and bottom-bar link.
- Visible 3px focus ring on links, buttons, tabs, inputs and selects.
- Field errors: `role="alert"`, `aria-describedby`, `aria-invalid`.
- Photos have descriptive alt text and `loading="lazy"`, `decoding="async"`.
- `prefers-reduced-motion` stops the spinner and all transitions.
- Intake mode buttons use `aria-pressed` in a labelled group.

Examples of what the browser check must still confirm: focus ring visibility on the indigo nav item, and the active
bottom-bar item on a phone width.

## 5. Build and boot

- `npm run typecheck`: pass.
- `npm run build`: pass (UI 197 kB, Worker 111 kB).
- `npx wrangler dev`: ready on 127.0.0.1:8787.
- `GET /api/me` without a session: `401 {"error":"Sign in required"}`.
- Vite proxy on 5173 forwards `/api` and `/auth`; `GET /auth/freebuff/session` returns `{"user":null}`.
- Schema: 27 statements run; tables created.

## 6. Live browser run (staff account, demo data)

Signed in through the preview browser as the desk account. Demo rows were loaded from the demo screen.

- **Queue:** 4 candidates, the Lenovo pair at 100 on top with all 5 signals and notes. Three weak pairs (49, 48) were
  hidden behind the toggle and appeared with "Different brands" and "Different zones" reasons.
- **Case page:** owner report and found item side by side, private details and private notes visible, no photo stored.
- **Flow:** Start review → note required → Ownership verified → pickup window → Mark ready for pickup → collected by
  "Asha Rao", ID checked → case returned. Item and report statuses changed; history listed all four steps.
- **Numbers:** with demo rows 6 logged, 1 returned, 16.7%, median 0.1 h. Without demo rows: zeros and the explanation.
- **Found items:** list, search/filter fields and the item detail panel opened. Demo data labels show.

### UI bugs found by this run, and fixed

1. The case page crashed to a blank screen: `useMemo` ran after two early returns, so the hook order changed. The
   memo was removed. This was the only crash found.
2. The item detail panel showed "undefined" for the zone: the detail query did not join `zones`. Fixed with a join.
3. The item detail showed the raw `in_storage` code. Now shown as "in storage".
4. A returned case left its other candidate pairs in the queue. Verified and returned cases now dismiss the remaining
   candidates for both the found item and the lost report.
5. History rows showed "Now in_review". Status text now reads "in review".

Items 2, 3 and 5 were fixed and type-checked, but the corrected detail panel was not viewed again: the panel was taken
over for manual use before the check.

## 7. Second browser pass (icons, dashboard, case)

Run on 10 Dec 2026 after the icon and accessibility pass. The desk account was signed in and the demo rows were loaded.

- **Found items:** 6 demo rows, the filter fields and a sharp inline SVG nav bar. No console error. The rows no
  longer carry a tag; the demo screen still owns the label and the dashboard still hides demo rows by default.
- **Log item:** full form with photo, category, zone, found date and time, title, brand, colour, storage, description
  and private notes. The page says "Auto-fill is off" because there is no vision key.
- **Candidates:** 4 rows, the Lenovo pair at 100 with 5 signals, the weak toggle at 3. The disclaimer is on the page.
- **Case page:** owner report and found item side by side, private details and private notes, no photo, the two desk
  actions and an empty history. Nothing was changed, so the database kept its state.
- **Numbers:** 0 with demo rows hidden; 6 logged, 0 returned and the desk-load numbers with the toggle on.
- **Audit log:** the seed, the four case steps and the handover from the earlier run, newest first.

### Copy bugs found in this pass, and fixed

1. The Numbers empty state said "the database holds no found items" while 6 demo items were in it. The dashboard now
   returns `demoItems`, and the page says "only 6 demo items are in the database. Tick Include demo data to count
   them".
2. `README.md` named endpoints that do not exist (`/api/staff/dashboard`, `/api/staff/demo`) and gave the wrong
   weights. Both now match `server/worker.ts` and `src/foundit/matching.ts`.
3. `docs/DATA-MODEL.md` was added: every table, every column and its use.

## 8. Not tested

- Owner screens in the browser: only a staff account was signed in, so the owner report form, the owner found list and
  the owner message list were not clicked. The API behind them is covered by `check:api` with a simulated owner.
- Intake save with a real camera photo, and the browser image resize path. The API rejects bad type and oversize files.
- A successful vision auto-fill. The route was called once with a real Gemini key: Google answered `402` because the
  key has no prepaid credit. The app now says "Auto-fill is off: the vision key has no quota left" instead of a
  generic error. The key was removed from `.dev.vars` afterwards, so the app is back to the honest "off" state.
- Phone widths (the preview browser showed the mobile bottom bar), screen readers and keyboard-only use.
- Print output of the shelf label (the print button opens the browser print dialog; the CSS was not printed).
