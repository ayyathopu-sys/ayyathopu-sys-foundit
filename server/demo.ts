/**
 * Demo rows for the desk demo. Every row has a `demo-` id and `is_demo = 1`,
 * so reset removes only demo data and the dashboard hides it by default.
 */

export interface DemoStatement {
  bind(...values: unknown[]): DemoStatement;
}

export interface DemoDb {
  prepare(query: string): DemoStatement;
  batch(statements: DemoStatement[]): Promise<unknown>;
}

interface DemoFoundRow {
  id: string;
  ref: string;
  category: string;
  title: string;
  description: string;
  brand: string | null;
  color: string | null;
  zone: string;
  foundAt: string;
  storage: string;
  notes: string;
}

interface DemoLostRow {
  id: string;
  ref: string;
  category: string;
  title: string;
  description: string;
  brand: string | null;
  color: string | null;
  zone: string;
  lostAt: string;
  privateDetails: string;
}

const HOUR = 3_600_000;

function ago(now: number, hours: number): string {
  return new Date(now - hours * HOUR).toISOString();
}

export function demoFound(now = Date.now()): DemoFoundRow[] {
  return [
    {
      id: 'demo-found-laptop',
      ref: 'FI-9001',
      category: 'electronics',
      title: 'Black Lenovo ThinkPad laptop',
      description: 'Black Lenovo ThinkPad laptop in a black sleeve with a charger.',
      brand: 'Lenovo',
      color: 'Black',
      zone: 'z-library',
      foundAt: ago(now, 2),
      storage: 'Shelf A, box 3',
      notes: 'Red panda sticker on the lid. Serial ends 4471.',
    },
    {
      id: 'demo-found-dell',
      ref: 'FI-9002',
      category: 'electronics',
      title: 'Black Dell laptop',
      description: 'Black Dell laptop, charger missing.',
      brand: 'Dell',
      color: 'Black',
      zone: 'z-block-b',
      foundAt: ago(now, 5),
      storage: 'Shelf B, box 1',
      notes: 'Dented corner on the right.',
    },
    {
      id: 'demo-found-wallet',
      ref: 'FI-9003',
      category: 'wallet',
      title: 'Brown leather wallet',
      description: '',
      brand: null,
      color: 'Brown',
      zone: 'z-cafeteria',
      foundAt: ago(now, 26),
      storage: 'Locked drawer 2',
      notes: 'Two cards inside and a bus pass. No cash counted.',
    },
    {
      id: 'demo-found-id',
      ref: 'FI-9004',
      category: 'id_card',
      title: 'Student ID card',
      description: '',
      brand: null,
      color: null,
      zone: 'z-block-a',
      foundAt: ago(now, 50),
      storage: 'Locked drawer 1',
      notes: 'Name matches the photo. No photocopy taken.',
    },
    {
      id: 'demo-found-bag',
      ref: 'FI-9005',
      category: 'bag',
      title: 'Navy blue backpack',
      description: 'Navy blue backpack with a laptop pocket and a water bottle.',
      brand: 'Wildcraft',
      color: 'Navy',
      zone: 'z-sports',
      foundAt: ago(now, 8),
      storage: 'Shelf C, box 2',
      notes: 'Keychain with a small metal torch.',
    },
    {
      id: 'demo-found-keys',
      ref: 'FI-9006',
      category: 'keys',
      title: 'Bunch of three keys',
      description: 'Three keys on a steel ring.',
      brand: null,
      color: 'Silver',
      zone: 'z-hostel',
      foundAt: ago(now, 12),
      storage: 'Locked drawer 1',
      notes: 'One blue plastic tag, number unreadable.',
    },
  ];
}

export function demoLost(now = Date.now()): DemoLostRow[] {
  return [
    {
      id: 'demo-lost-lenovo',
      ref: 'LR-9001',
      category: 'electronics',
      title: 'Lenovo ThinkPad laptop',
      description: 'Black Lenovo ThinkPad in a black sleeve, with its charger.',
      brand: 'Lenovo',
      color: 'Black',
      zone: 'z-library',
      lostAt: ago(now, 4),
      privateDetails: 'Red panda sticker on the lid. Serial ends 4471.',
    },
    {
      id: 'demo-lost-hp',
      ref: 'LR-9002',
      category: 'electronics',
      title: 'Black HP laptop',
      description: 'Black HP laptop, no charger.',
      brand: 'HP',
      color: 'Black',
      zone: 'z-cafeteria',
      lostAt: ago(now, 6),
      privateDetails: 'Blue wallpaper with a mountain photo.',
    },
    {
      id: 'demo-lost-headphones',
      ref: 'LR-9003',
      category: 'accessories',
      title: 'White wireless earbuds',
      description: 'White earbuds in a white case.',
      brand: null,
      color: 'White',
      zone: 'z-block-a',
      lostAt: ago(now, 30),
      privateDetails: 'Small scratch on the left bud. Case has a yellow band.',
    },
  ];
}

const FOUND_INSERT =
  'INSERT INTO found_items (id, ref_code, logged_by, category, title, description, brand, color, zone_id, found_at, storage_location, photo_data, photo_type, photo_hash, ai_suggested, quick_log, status, created_at, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 0, 0, ?, ?, 1)';

const LOST_INSERT =
  'INSERT INTO lost_reports (id, ref_code, owner_id, category, title, description, brand, color, zone_id, lost_at, private_details, status, created_at, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)';

/** Delete only rows whose id starts with `demo-`. One batch, six statements. */
export async function resetDemo(db: DemoDb): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM handovers WHERE match_id IN (SELECT id FROM matches WHERE lost_report_id LIKE 'demo-%')"),
    db.prepare("DELETE FROM notifications WHERE match_id IN (SELECT id FROM matches WHERE lost_report_id LIKE 'demo-%')"),
    db.prepare("DELETE FROM matches WHERE lost_report_id LIKE 'demo-%'"),
    db.prepare("DELETE FROM found_private_notes WHERE found_item_id LIKE 'demo-%'"),
    db.prepare("DELETE FROM found_items WHERE id LIKE 'demo-%'"),
    db.prepare("DELETE FROM lost_reports WHERE id LIKE 'demo-%'"),
  ]);
}

export interface SeedResult {
  foundItems: number;
  lostReports: number;
  lostIds: string[];
}

/** Reset, then write the demo rows in four batches. */
export async function seedDemo(db: DemoDb, userId: string, now = Date.now()): Promise<SeedResult> {
  await resetDemo(db);
  const stamp = new Date(now).toISOString();
  const found = demoFound(now);
  const lost = demoLost(now);

  await db.batch(
    found.map((item) =>
      db
        .prepare(FOUND_INSERT)
        .bind(
          item.id,
          item.ref,
          userId,
          item.category,
          item.title,
          item.description,
          item.brand,
          item.color,
          item.zone,
          item.foundAt,
          item.storage,
          'in_storage',
          stamp,
        ),
    ),
  );
  await db.batch(
    found.map((item) => db.prepare('INSERT INTO found_private_notes (found_item_id, notes) VALUES (?, ?)').bind(item.id, item.notes)),
  );
  await db.batch(
    lost.map((report) =>
      db
        .prepare(LOST_INSERT)
        .bind(
          report.id,
          report.ref,
          'demo-owner',
          report.category,
          report.title,
          report.description,
          report.brand,
          report.color,
          report.zone,
          report.lostAt,
          report.privateDetails,
          'open',
          stamp,
        ),
    ),
  );

  return { foundItems: found.length, lostReports: lost.length, lostIds: lost.map((report) => report.id) };
}
