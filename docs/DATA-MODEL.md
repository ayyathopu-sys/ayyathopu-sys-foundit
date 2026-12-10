# Data model — every table and every column

The database is SQLite (Cloudflare D1). The schema is `server/schema.sql`. The server creates it on the first
request, so a fresh database needs no manual step. All times are ISO 8601 text in UTC (`2026-12-10T09:54:00.000Z`).
The desk shows them in `VENUE_TIMEZONE` (default `Asia/Kolkata`).

## 1. `profiles` — one row per signed-in person

Created on the first sign-in. The role lives here and nowhere else.

| Column | Type | Use |
| --- | --- | --- |
| `id` | TEXT, primary key | The Freebuff account id. Every other table points here. |
| `email` | TEXT | Matched against `STAFF_EMAILS`. Shown in the audit log. |
| `full_name` | TEXT | Shown in the header and beside each audit row. |
| `role` | TEXT, `owner` or `staff` | Decides which screens and routes the server allows. Not editable by the user. |
| `created_at` | TEXT | When the account first signed in. |

Index `idx_profiles_role` supports the "is any staff member here yet?" check.

## 2. `zones` — the places on campus

Six rows, seeded by the server: Library, Cafeteria (group `central`); Block A, Block B (`north`); Sports Complex,
Hostel Gate (`south`).

| Column | Type | Use |
| --- | --- | --- |
| `id` | TEXT, primary key | `z-library`, `z-cafeteria`, and so on. Stored on items and reports. |
| `name` | TEXT | Shown to people, for example "Sports Complex". |
| `zone_group` | TEXT | `central`, `north` or `south`. Two zones in the same group score half the zone points. |
| `sort` | INTEGER | The order of the zone list and the filters. |

## 3. `lost_reports` — what an owner says they lost

| Column | Type | Use |
| --- | --- | --- |
| `id` | TEXT, primary key | Internal id (a UUID). |
| `ref_code` | TEXT, unique | The code the owner sees, for example `LR-9001`. Made from the `LR` counter. |
| `owner_id` | TEXT | The owner's `profiles.id`. The server checks it on every read and write. |
| `category` | TEXT | One of the ten categories in `src/foundit/types.ts`. Must equal the found item's category to score. |
| `title` | TEXT | Short name, for example "Lenovo ThinkPad laptop". Used in the text signal. |
| `description` | TEXT | Outside look only. Public to the desk; used in the text signal. |
| `brand` | TEXT, nullable | Brand signal (20 points). |
| `color` | TEXT, nullable | Colour signal (20 points), matched by colour family. |
| `zone_id` | TEXT | Where the loss happened. Zone signal (15 points). |
| `lost_at` | TEXT | When the loss happened. The time signal counts from here. |
| `private_details` | TEXT, nullable | Proof of ownership, for example a sticker or a serial ending. Shown only on the matching case page to staff and the owner. Never in a public list or a message. |
| `status` | TEXT | `open` → `in_review` → `ready_for_pickup` → `returned`, or `closed` by the owner. |
| `created_at` | TEXT | When the report was filed. |
| `is_demo` | INTEGER | 1 for demo rows. The dashboard leaves them out by default, and demo reset deletes only these rows. |

## 4. `found_items` — what the desk holds

| Column | Type | Use |
| --- | --- | --- |
| `id` | TEXT, primary key | Internal id. Demo ids start with `demo-`, which makes reset safe. |
| `ref_code` | TEXT, unique | The code on the shelf label, for example `FI-9001`. |
| `logged_by` | TEXT | The staff member who logged it. |
| `category` | TEXT | The same ten categories. ID card, wallet and document are sensitive. |
| `title` | TEXT | Short name. Shown to staff only in full. |
| `description` | TEXT | Outside look. Used in the text signal. |
| `brand` | TEXT, nullable | Brand signal. |
| `color` | TEXT, nullable | Colour signal. Never stored for ID card, wallet or document. |
| `zone_id` | TEXT | Where the item was found. Zone signal. |
| `found_at` | TEXT | When the item was found. The time signal counts from here. |
| `storage_location` | TEXT, nullable | Shelf or box. Staff only. Never in a public list or a message. |
| `photo_data` | TEXT, nullable | Base64 photo, already resized in the browser. Kept in the row so there is no second store to secure. |
| `photo_type` | TEXT, nullable | MIME type: `image/jpeg`, `image/png` or `image/webp`. |
| `photo_hash` | TEXT, nullable | SHA-256 of the photo. Proves the stored bytes did not change. |
| `ai_suggested` | INTEGER | 1 when the person accepted a photo auto-fill. Shown as a small note. |
| `quick_log` | INTEGER | 1 when the row came from Quick log (four fields). |
| `status` | TEXT | `in_storage` → `claim_in_review` → `ready_for_pickup` → `returned`, or `disposed`. |
| `created_at` | TEXT | When the desk logged it. The "median hours to return" clock starts here. |
| `is_demo` | INTEGER | 1 for demo rows. |

## 5. `found_private_notes` — staff-only proof

Separate from `found_items` on purpose: a query that lists items cannot leak these notes by accident.

| Column | Type | Use |
| --- | --- | --- |
| `found_item_id` | TEXT, primary key | The item these notes belong to. One row per item. |
| `notes` | TEXT | Marks, serial numbers, contents. Shown only on the case page to staff. Never sent to the vision model. |

## 6. `matches` — one row per lost/found pair that passed the rules

| Column | Type | Use |
| --- | --- | --- |
| `id` | TEXT, primary key | Case id. The case page URL uses it. |
| `lost_report_id` | TEXT | The report side of the pair. |
| `found_item_id` | TEXT | The found item side of the pair. |
| `score` | INTEGER | 0 to 100 from the rule engine. A pair under 30 is not stored. |
| `reasons` | TEXT | JSON array of signals: name, weight, value, points, note. The queue prints it, so every score has a visible reason. |
| `status` | TEXT | `candidate` → `in_review` → `verified` → `ready_for_pickup` → `returned`; also `dismissed` and `rejected`. |
| `reviewed_by` | TEXT, nullable | Staff profile id for the first review. |
| `reviewed_at` | TEXT, nullable | When that review happened. |
| `notes` | TEXT, nullable | The staff note from the review, for example "serial matches". |
| `created_at` | TEXT | When the engine created the pair. |

`UNIQUE (lost_report_id, found_item_id)` stops duplicates. Indexes cover the queue (`status, score DESC`) and each
side of the pair.

## 7. `handovers` — the in-person record

Written once, when staff close a case. There is no ID number column: the app records that an ID was checked, not the
ID itself.

| Column | Type | Use |
| --- | --- | --- |
| `id` | TEXT, primary key | Handover id. |
| `match_id` | TEXT, unique | The case that was closed. One handover per case. |
| `handed_by` | TEXT | The staff profile id that gave the item back. |
| `handed_to_name` | TEXT | The name typed at the desk. |
| `id_checked` | INTEGER | 1 when the staff member ticked "I checked the ID". |
| `handed_at` | TEXT | When the item left the desk. The median-hours number uses this. |
| `notes` | TEXT, nullable | Optional desk note. |

## 8. `notifications` — owner messages

| Column | Type | Use |
| --- | --- | --- |
| `id` | TEXT, primary key | Message id. |
| `user_id` | TEXT | The owner who gets the message. |
| `type` | TEXT | `match_review`, `ready_for_pickup` or `returned`. One message per step. |
| `body` | TEXT | The text. It carries the ref code, the category and the desk name only: no brand, colour, photo, description or storage place. |
| `match_id` | TEXT, nullable | The case the message is about. `UNIQUE (user_id, match_id, type)` keeps one message per step. |
| `read` | INTEGER | 0 or 1, for the "new" mark. |
| `created_at` | TEXT | When the message was written. |

## 9. `audit_logs` — insert-only history

| Column | Type | Use |
| --- | --- | --- |
| `id` | TEXT, primary key | Row id. |
| `actor_id` | TEXT, nullable | Who did it. Null for a system seed. |
| `action` | TEXT | For example `report.created`, `match.in_review`, `match.return`, `demo.seeded`. |
| `entity_type` | TEXT | `lost_report`, `found_item`, `match`, `demo`. |
| `entity_id` | TEXT | The id of the row that changed. |
| `details` | TEXT | JSON with the old status, the new status, the note and the handover flag. |
| `created_at` | TEXT | When it happened. Ordering uses this index. |

The app has no update or delete route for this table.

## 10. `counters` — ref codes

| Column | Type | Use |
| --- | --- | --- |
| `key` | TEXT, primary key | `LR` or `FI`. |
| `value` | INTEGER | Last number used. `UPDATE ... RETURNING` makes each code unique even with two requests at once. |

## Demo data

`POST /api/demo/seed` writes 6 found items (`FI-9001`…`FI-9006`) and 3 lost reports (`LR-9001`…`LR-9003`), then runs
the rule engine. Every row has `is_demo = 1`. `POST /api/demo/reset` deletes only ids that start with `demo-`.

| Ref | Item | Category | Zone | Why it is in the set |
| --- | --- | --- | --- | --- |
| FI-9001 | Black Lenovo ThinkPad laptop | Electronics | Library | The real pair for LR-9001 (score 100). |
| FI-9002 | Black Dell laptop | Electronics | Block B | Near miss: same colour, other brand and zone. |
| FI-9003 | Brown leather wallet | Wallet | Cafeteria | Sensitive category: no photo, no public colour. |
| FI-9004 | Student ID card | ID card | Block A | Sensitive category; the form refuses a photo. |
| FI-9005 | Navy blue backpack | Bag | Sports Complex | A different category, so it never pairs. |
| FI-9006 | Bunch of three keys | Keys | Hostel Gate | A quick-log style item with no brand. |
| LR-9001 | Lenovo ThinkPad laptop | Electronics | Library | Top candidate against FI-9001. |
| LR-9002 | Black HP laptop | Electronics | Cafeteria | Brand cap shows: both brands known and different caps at 49. |
| LR-9003 | White wireless earbuds | Accessories | Block A | No matching found item: an empty result is honest. |

The demo writes no handover, so the Numbers page shows 0 returned until you close a case on the case page. That is
deliberate: the return number must come from a real step, not from seed data.
