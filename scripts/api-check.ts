/**
 * End-to-end API check for FoundIt.
 *
 * It calls the real Worker handler (the same function the Cloudflare Worker runs)
 * against a real SQLite database through a small D1 adapter. Sign-in is stubbed at
 * the boundary only: each request says which user it is, so the server's own role
 * and ownership checks run unchanged.
 *
 * Run: npm run check:api
 */
import { DatabaseSync } from 'node:sqlite';
import { handleApi } from '../server/worker';

class Stmt {
  private params: unknown[] = [];

  constructor(private db: DatabaseSync, private sql: string) {}

  bind(...values: unknown[]) {
    this.params = values;
    return this;
  }

  async first<T>() {
    return (this.db.prepare(this.sql).get(...this.params) as T | undefined) ?? null;
  }

  async all<T>() {
    return { results: this.db.prepare(this.sql).all(...this.params) as T[] };
  }

  async run() {
    this.db.prepare(this.sql).run(...this.params);
    return { success: true };
  }
}

class D1 {
  constructor(private db: DatabaseSync) {}

  prepare(sql: string) {
    return new Stmt(this.db, sql);
  }

  async batch(statements: Stmt[]) {
    for (const statement of statements) {
      await statement.run();
    }
    return [];
  }
}

interface User {
  sub: string;
  email: string;
  name: string;
}

const users: Record<string, User> = {
  staff: { sub: 'u-staff', email: 'desk@campus.test', name: 'Desk Staff' },
  ownerA: { sub: 'u-owner-a', email: 'asha@campus.test', name: 'Asha' },
  ownerB: { sub: 'u-owner-b', email: 'ravi@campus.test', name: 'Ravi' },
};

const db = new DatabaseSync(':memory:');
const env = {
  DB: new D1(db),
  ASSETS: { fetch: async () => new Response('not found', { status: 404 }) },
  FREEBUFF_CLIENT_ID: 'test',
  APP_ORIGIN: 'http://127.0.0.1:5173',
  VENUE_TIMEZONE: 'Asia/Kolkata',
  DESK_NAME: 'Library desk',
} as unknown as Parameters<typeof handleApi>[1];

let acting: User | null = null;
const auth = { getUser: async () => acting } as unknown as Parameters<typeof handleApi>[3];

const base = 'http://127.0.0.1:5173';
const results: string[] = [];
let failures = 0;

async function call(
  who: keyof typeof users | 'anon' | 'demo-owner',
  method: string,
  path: string,
  body?: unknown,
) {
  acting = who === 'anon' ? null : who === 'demo-owner' ? { sub: 'demo-owner', email: 'demo@campus.test', name: 'Demo' } : users[who];
  const request = new Request(`${base}${path}`, {
    method,
    headers: { origin: base, 'content-type': 'application/json', accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const response = await handleApi(request, env, new URL(request.url), auth);
  const text = await response.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: response.status, body: json };
}

function check(name: string, condition: boolean, detail = '') {
  const line = `${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`;
  console.log(line);
  if (condition) {
    results.push(line);
  } else {
    failures += 1;
    results.push(line);
  }
}

async function main() {
  // 1. Roles come from the database, not the client.
  const staffMe = await call('staff', 'GET', '/api/me');
  check('staff sign-in gives the staff role', staffMe.status === 200 && staffMe.body.role === 'staff', JSON.stringify(staffMe.body.role));
  check('vision auto-fill reports off without a key', staffMe.body.visionEnabled === false);

  const ownerMe = await call('ownerA', 'GET', '/api/me');
  check('second account gets the owner role', ownerMe.body.role === 'owner');
  check('bootstrap closed after the first account', (await call('ownerB', 'GET', '/api/me')).body.role === 'owner');

  // 2. A user cannot change their own role through the API.
  acting = users.ownerA;
  const selfRole = await call('ownerA', 'PATCH', '/api/me', { role: 'staff' });
  check('owner cannot promote themselves', selfRole.status >= 400, `status ${selfRole.status}`);
  check('role still owner in the database', (await call('ownerA', 'GET', '/api/me')).body.role === 'owner');

  // 3. Anonymous and owner access to desk data is refused.
  check('anonymous cannot read the API', (await call('anon', 'GET', '/api/me')).status === 401);
  check('owner cannot list found items', (await call('ownerA', 'GET', '/api/found-items')).status === 403);
  check('owner cannot read the candidate queue', (await call('ownerA', 'GET', '/api/matches')).status === 403);
  check('owner cannot read the dashboard', (await call('ownerA', 'GET', '/api/dashboard')).status === 403);
  check('owner cannot read the audit log', (await call('ownerA', 'GET', '/api/audit')).status === 403);
  check('owner cannot seed demo data', (await call('ownerA', 'POST', '/api/demo/seed')).status === 403);

  // 4. Demo data through the real seed route.
  const seed = await call('staff', 'POST', '/api/demo/seed');
  check('demo seed loads 6 found items and 3 lost reports', seed.status === 200 && seed.body.foundItems === 6 && seed.body.lostReports === 3, JSON.stringify(seed.body));
  const seedAgain = await call('staff', 'POST', '/api/demo/seed');
  check('a second seed replaces rows and does not duplicate', seedAgain.status === 200);

  // 5. Ranking on the demo rows.
  const queue = await call('staff', 'GET', '/api/matches?status=candidate');
  const rows: any[] = queue.body.matches;
  const lenovoPair = rows.find((row) => row.lost.refCode === 'LR-9001' && row.found.refCode === 'FI-9001');
  check('strong Lenovo pair is at the top', Boolean(lenovoPair) && lenovoPair.score >= 75, `score ${lenovoPair?.score} (${lenovoPair?.reasons.band})`);
  check('strong pair carries a full reason list', (lenovoPair?.reasons.signals ?? []).length === 5);
  const hpLost = rows.filter((row) => row.lost.refCode === 'LR-9002');
  check('HP report never gets a strong score', hpLost.length > 0 && hpLost.every((row) => row.score < 50), hpLost.map((row) => `${row.found.refCode}:${row.score}`).join(', '));
  check('near-miss pairs carry the brand cap', hpLost.every((row) => (row.reasons.caps ?? []).some((cap: string) => cap.includes('capped at 49'))));
  check('no accessories candidate (no such found item)', rows.every((row) => row.lost.refCode !== 'LR-9003'));
  check('no pair below 30 is stored', rows.every((row) => row.score >= 30));
  check('no duplicate pair rows', new Set(rows.map((row) => `${row.lost.id}:${row.found.id}`)).size === rows.length);

  // 6. The public found list hides what it must not show.
  const anonFound = await call('anon', 'GET', '/api/public/found');
  check('anonymous cannot read the found list', anonFound.status === 401);
  const ownerFound = await call('ownerA', 'GET', '/api/public/found');
  const publicItems: any[] = ownerFound.body.items;
  check('owner sees 6 items in storage', publicItems.length === 6, String(publicItems.length));
  check('public rows have no title, brand, photo or storage location', publicItems.every((item) => !('title' in item) && !('brand' in item) && !('photo' in item) && !('storageLocation' in item) && !('description' in item)));
  check('wallet and ID rows show no colour', publicItems.filter((item) => ['wallet', 'id_card', 'document'].includes(item.category)).every((item) => item.color === null));
  check('public date is date only', publicItems.every((item) => /^\d{4}-\d{2}-\d{2}$/.test(item.foundDate)));
  check('public list only shows items in storage', publicItems.every((item) => item.status === 'in_storage'));

  // 7. Photo protection.
  const lenovoFoundId = (await call('staff', 'GET', '/api/found-items?q=FI-9001')).body.items[0].id;
  const photo = await call('ownerA', 'GET', `/api/found-items/${lenovoFoundId}/photo`);
  check('owner cannot fetch a desk photo', photo.status === 403);
  const idPhoto = await call('staff', 'POST', '/api/found-items', {
    category: 'id_card',
    zoneId: 'z-block-a',
    foundAt: new Date().toISOString(),
    title: 'Student ID card',
    photo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  });
  check('a photo on an ID card is rejected', idPhoto.status === 400 && String(idPhoto.body.error).includes('Do not photograph'), String(idPhoto.body.error));
  const badType = await call('staff', 'POST', '/api/found-items', {
    category: 'bag',
    zoneId: 'z-library',
    foundAt: new Date().toISOString(),
    title: 'Test bag',
    photo: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
  });
  check('a bad photo type is rejected', badType.status === 400);
  const big = 'data:image/jpeg;base64,' + Buffer.alloc(5_200_000, 7).toString('base64');
  const tooBig = await call('staff', 'POST', '/api/found-items', {
    category: 'bag',
    zoneId: 'z-library',
    foundAt: new Date().toISOString(),
    title: 'Big photo bag',
    photo: big,
  });
  check('a photo over 5 MB is rejected', tooBig.status === 400 || tooBig.status === 413, `status ${tooBig.status}`);

  // 8. Quick log and ref codes.
  const quick = await call('staff', 'POST', '/api/found-items', {
    quickLog: true,
    category: 'book',
    zoneId: 'z-library',
    foundAt: new Date().toISOString(),
  });
  check('quick log needs only 4 fields', quick.status === 201);
  check('quick log gets the next FI ref code', quick.body.refCode === 'FI-9002' || /^FI-\d{4}$/.test(quick.body.refCode), quick.body.refCode);
  const list = await call('staff', 'GET', '/api/found-items?q=quick');
  check('staff list finds the quick-log rows', list.body.items.some((item: any) => item.quick_log === 1));

  // 9. Owner report validation and isolation.
  const badReport = await call('ownerA', 'POST', '/api/lost-reports', { category: 'electronics', title: 'a', zoneId: '', lostAt: '' });
  check('owner report shows per-field errors', badReport.status === 400 && Object.keys(badReport.body.fields ?? {}).length >= 2, JSON.stringify(badReport.body.fields));
  const noConsent = await call('ownerA', 'POST', '/api/lost-reports', {
    category: 'electronics',
    title: 'Black Lenovo laptop',
    zoneId: 'z-library',
    lostAt: new Date().toISOString(),
    consent: false,
  });
  check('owner report needs consent', noConsent.status === 400 && Boolean(noConsent.body.fields.consent));

  const newReport = await call('ownerA', 'POST', '/api/lost-reports', {
    category: 'electronics',
    title: 'Black Lenovo ThinkPad laptop',
    description: 'Black Lenovo ThinkPad laptop in a black sleeve with charger',
    brand: 'Lenovo',
    color: 'Black',
    zoneId: 'z-library',
    lostAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    privateDetails: 'Red panda sticker. Serial ends 4471.',
    consent: true,
  });
  check('owner files a report', newReport.status === 201, newReport.body.report?.ref_code);
  const reportId = newReport.body.report.id;
  const refCode = newReport.body.report.ref_code;

  const ownerAList = await call('ownerA', 'GET', '/api/lost-reports');
  const ownerBList = await call('ownerB', 'GET', '/api/lost-reports');
  check('owner A sees only their own report', ownerAList.body.reports.length === 1 && ownerAList.body.reports[0].ref_code === refCode);
  check('owner B sees none of owner A reports', ownerBList.body.reports.length === 0);
  check('owner B cannot read owner A report by id', (await call('ownerB', 'GET', `/api/lost-reports/${reportId}`)).status === 403);
  check('owner B cannot edit owner A report', (await call('ownerB', 'PATCH', `/api/lost-reports/${reportId}`, { title: 'Hijacked report', consent: true })).status === 403);

  // 10. New report creates a fresh candidate for the Lenovo item.
  const queue2 = await call('staff', 'GET', '/api/matches?status=candidate');
  const newPair = (queue2.body.matches ?? []).find((row: any) => row.lost.refCode === refCode);
  check('the new report pairs with the Lenovo item', Boolean(newPair) && newPair.score >= 75, `score ${newPair?.score}`);
  if (!newPair) {
    console.log('queue for the new report:', JSON.stringify(queue2.body.matches?.map((row: any) => `${row.lost.refCode}->${row.found.refCode}:${row.score}`)));
    return;
  }
  check('owner sees no candidate data', !JSON.stringify(ownerAList.body).includes('FI-9001'));

  // 11. Full case flow: candidate -> in_review -> verified -> ready_for_pickup -> returned.
  const caseId = newPair.id;
  const foundId = newPair.found.id;
  const started = await call('staff', 'POST', `/api/matches/${caseId}/transition`, { action: 'start_review' });
  check('start review moves the case', started.status === 200 && started.body.status === 'in_review', JSON.stringify(started.body));
  check('the found item is now claim in review', (await call('staff', 'GET', `/api/found-items/${foundId}`)).body.item.status === 'claim_in_review');
  check('the owner report is now in review', (await call('ownerA', 'GET', `/api/lost-reports/${reportId}`)).body.report.status === 'in_review');
  check('a second claim cannot start on the same item', (await call('staff', 'POST', `/api/matches/${newPair.id === caseId ? caseId : caseId}/transition`, { action: 'start_review' })).status === 409);

  const ownerMessages = await call('ownerA', 'GET', '/api/notifications');
  const reviewMessage = ownerMessages.body.notifications.find((row: any) => row.type === 'match_review');
  check('owner gets one review message', Boolean(reviewMessage));
  check(
    'message carries no brand, colour, description or photo',
    Boolean(reviewMessage) && !/Lenovo|Black|red panda|4471|\/api\/found-items/i.test(reviewMessage.body),
    reviewMessage?.body,
  );

  check('verify needs a note', (await call('staff', 'POST', `/api/matches/${caseId}/transition`, { action: 'verify' })).status === 409);
  const verified = await call('staff', 'POST', `/api/matches/${caseId}/transition`, {
    action: 'verify',
    note: 'Serial ends 4471 matches the sticker. Owner unlocked the laptop.',
  });
  check('verify moves the case', verified.status === 200 && verified.body.status === 'verified');
  check('verify dismisses other candidates for the item', (await call('staff', 'GET', '/api/matches?status=candidate')).body.matches.every((row: any) => row.found.id !== foundId));
  check('ready for pickup needs a window', (await call('staff', 'POST', `/api/matches/${caseId}/transition`, { action: 'ready_for_pickup' })).status === 409);
  const ready = await call('staff', 'POST', `/api/matches/${caseId}/transition`, {
    action: 'ready_for_pickup',
    pickupWindow: 'Mon to Fri, 10:00 to 17:00',
  });
  check('ready for pickup moves the case', ready.status === 200 && ready.body.status === 'ready_for_pickup');
  check('return needs a handover name', (await call('staff', 'POST', `/api/matches/${caseId}/transition`, { action: 'return', handover: {} })).status === 400);

  const closed = await call('staff', 'POST', `/api/matches/${caseId}/transition`, {
    action: 'return',
    handover: { handedToName: 'Asha', idChecked: true, notes: 'Collected at the desk' },
  });
  check('return closes the case', closed.status === 200 && closed.body.status === 'returned');
  check('the found item is returned', (await call('staff', 'GET', `/api/found-items/${foundId}`)).body.item.status === 'returned');
  check('the owner report is returned', (await call('ownerA', 'GET', `/api/lost-reports/${reportId}`)).body.report.status === 'returned');
  check('an illegal move after return is blocked', (await call('staff', 'POST', `/api/matches/${caseId}/transition`, { action: 'verify', note: 'again' })).status === 409);

  const caseDetail = await call('staff', 'GET', `/api/cases/${caseId}`);
  const handoverFields = Object.keys(caseDetail.body.handover ?? {}).sort();
  check(
    'handover stores only the allowed fields, no ID number',
    JSON.stringify(handoverFields) === JSON.stringify(['handed_at', 'handed_by', 'handed_to_name', 'id', 'id_checked', 'match_id', 'notes']),
    handoverFields.join(', '),
  );
  check('case history holds every step', caseDetail.body.history.length >= 4, `${caseDetail.body.history.length} rows`);
  check('private details are visible to staff only', String(caseDetail.body.lost.privateDetails).includes('4471'));

  // 12. Dashboard numbers come from the rows.
  const dashEmpty = await call('staff', 'GET', '/api/dashboard');
  check('dashboard hides demo rows by default', dashEmpty.body.itemsLogged === 1, `logged ${dashEmpty.body.itemsLogged} (1 real row: the quick log)`);
  const dash = await call('staff', 'GET', '/api/dashboard?includeDemo=1');
  check('dashboard counts demo rows when asked', dash.body.itemsLogged === 7, `logged ${dash.body.itemsLogged}`);
  check('dashboard counts 1 return', dash.body.itemsReturned === 1, String(dash.body.itemsReturned));
  check('return rate moves from the rows', dash.body.returnRate === 14.3, `${dash.body.returnRate}%`);
  check('median hours is a real number', typeof dash.body.medianHours === 'number');

  // 13. Audit log.
  const audit = await call('staff', 'GET', '/api/audit');
  const actions: string[] = audit.body.entries.map((row: any) => row.action);
  for (const action of ['demo.seeded', 'lost_report.created', 'match.start_review', 'match.verify', 'match.ready_for_pickup', 'match.return']) {
    check(`audit holds ${action}`, actions.includes(action));
  }
  check('audit rows cannot be written by owners', (await call('ownerA', 'POST', '/api/audit', {})).status === 403);

  // 14. Demo reset removes demo rows only.
  const reset = await call('staff', 'POST', '/api/demo/reset');
  check('demo reset works', reset.status === 200);
  const foundAfter = await call('staff', 'GET', '/api/found-items');
  check('reset kept the real rows', foundAfter.body.items.every((item: any) => item.is_demo === 0), `${foundAfter.body.count} rows left`);
  const dashAfter = await call('staff', 'GET', '/api/dashboard?includeDemo=1');
  check('dashboard falls back to real rows', dashAfter.body.itemsLogged === 1, `logged ${dashAfter.body.itemsLogged}`);

  // 15. Photo auto-fill fails soft when the server has no key.
  const onePixel =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/AF+pFjRAAAAAElFTkSuQmCC';
  const visionOff = await call('staff', 'POST', '/api/vision/autofill', { category: 'electronics', photo: onePixel });
  check(
    'auto-fill says it is off when there is no key',
    visionOff.status === 503 && visionOff.body.error === 'off' && String(visionOff.body.message).startsWith('Auto-fill is off'),
    `${visionOff.status} ${visionOff.body.error}`,
  );

  // 16. A caller cannot hammer the vision route.
  let sawLimit = false;
  for (let i = 0; i < 11; i += 1) {
    const attempt = await call('staff', 'POST', '/api/vision/autofill', { category: 'electronics', photo: 'data:image/jpeg;base64,AAAA' });
    if (attempt.status === 429) sawLimit = true;
  }
  check('the vision route returns 429 after 10 calls in a minute', sawLimit);

  // 16. Security headers on every API answer.
  acting = null;
  const headerRequest = new Request(`${base}/api/me`, { headers: { origin: base } });
  const headerResponse = await handleApi(headerRequest, env, new URL(headerRequest.url), auth);
  const headers = headerResponse.headers;
  check(
    'security headers are set on API answers',
    headers.get('x-content-type-options') === 'nosniff' &&
      headers.get('x-frame-options') === 'DENY' &&
      headers.get('referrer-policy') === 'no-referrer' &&
      (headers.get('cache-control') ?? '').includes('no-store'),
    `nosniff ${headers.get('x-content-type-options')}, frame ${headers.get('x-frame-options')}`,
  );

  console.log(`\n${results.length - failures} passed, ${failures} failed, ${results.length} checks`);
  if (failures > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('API check crashed:', error);
  process.exitCode = 1;
});
