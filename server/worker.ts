import { createFreebuffAuth, isSameOriginRequest } from '@freebuff/auth';
import type { FreebuffAuth } from '@freebuff/auth';
import schemaSql from './schema.sql';
import {
  ACTIVE_MATCH_STATUSES,
  isCategory,
  isSensitive,
  categoryLabel,
  type MatchStatus,
} from '../src/foundit/types';
import { scorePair, type MatchItem, type ZoneInfo } from '../src/foundit/matching';
import { transition, type CaseAction } from '../src/foundit/workflow';

interface D1Result<T> {
  results: T[];
}

interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<D1Result<T>>;
  run(): Promise<unknown>;
}

interface D1Database {
  prepare(query: string): D1Statement;
}

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  DB: D1Database;
  FREEBUFF_CLIENT_ID: string;
  FREEBUFF_ISSUER?: string;
  APP_ORIGIN: string;
  VENUE_TIMEZONE?: string;
  DESK_NAME?: string;
  STAFF_EMAILS?: string;
  VISION_API_KEY?: string;
  VISION_MODEL?: string;
  VISION_BASE_URL?: string;
  GEMINI_API_KEY?: string;
}

// Google Gemini is the default vision provider. Any OpenAI-compatible model also works.
// One photo, one call, three fields. No agent framework is needed for this.
function visionConfig(env: Env) {
  const geminiOnly = !env.VISION_API_KEY && Boolean(env.GEMINI_API_KEY);
  const key = env.VISION_API_KEY || env.GEMINI_API_KEY || '';
  const base = (
    env.VISION_BASE_URL ||
    (geminiOnly ? 'https://generativelanguage.googleapis.com/v1beta/openai' : 'https://api.openai.com/v1')
  ).replace(/\/$/, '');
  const model = env.VISION_MODEL || (geminiOnly ? 'gemini-2.5-flash' : '');
  return { key, base, model, enabled: Boolean(key && model) };
}

interface Profile {
  id: string;
  email: string | null;
  full_name: string | null;
  role: 'owner' | 'staff';
}

const BODY_LIMIT = 6_000_000;
const PHOTO_LIMIT = 5_000_000;

const ZONES = [
  { id: 'z-library', name: 'Library', group: 'central', sort: 1 },
  { id: 'z-cafeteria', name: 'Cafeteria', group: 'central', sort: 2 },
  { id: 'z-block-a', name: 'Block A', group: 'north', sort: 3 },
  { id: 'z-block-b', name: 'Block B', group: 'north', sort: 4 },
  { id: 'z-sports', name: 'Sports Complex', group: 'south', sort: 5 },
  { id: 'z-hostel', name: 'Hostel Gate', group: 'south', sort: 6 },
];

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'x-robots-tag': 'noindex, nofollow',
};

// Per-isolate rate limit. It stops one account from spending the vision key or
// flooding the database. A Worker can run more than one isolate, so this is a
// brake, not a quota.
const RATE_WINDOW_MS = 60_000;
const VISION_LIMIT = 10;
const WRITE_LIMIT = 120;
const rateBuckets = new Map<string, { count: number; reset: number }>();

function rateLimited(key: string, limit: number): boolean {
  const now = Date.now();
  if (rateBuckets.size > 2000) {
    for (const [name, bucket] of rateBuckets) if (bucket.reset <= now) rateBuckets.delete(name);
  }
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.reset <= now) {
    rateBuckets.set(key, { count: 1, reset: now + RATE_WINDOW_MS });
    return false;
  }
  bucket.count += 1;
  return bucket.count > limit;
}

function tooMany(retryAfterSeconds = 60) {
  return new Response(JSON.stringify({ error: 'Too many requests. Wait a minute and try again.' }), {
    status: 429,
    headers: {
      ...SECURITY_HEADERS,
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'private, no-store',
      'retry-after': String(retryAfterSeconds),
    },
  });
}

function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  const type = headers.get('content-type') ?? '';
  if (type.includes('text/html')) {
    headers.set(
      'content-security-policy',
      "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self' https://static.cloudflareinsights.com; connect-src 'self' https://freebuff.com https://cloudflareinsights.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...SECURITY_HEADERS,
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'private, no-store',
    },
  });
}

function fail(status: number, error: string, fields?: Record<string, string>) {
  return json({ error, fields }, status);
}

function nowIso() {
  return new Date().toISOString();
}

function uid() {
  return crypto.randomUUID();
}

async function one<T>(env: Env, sql: string, ...params: unknown[]): Promise<T | null> {
  return env.DB.prepare(sql).bind(...params).first<T>();
}

async function many<T>(env: Env, sql: string, ...params: unknown[]): Promise<T[]> {
  const result = await env.DB.prepare(sql).bind(...params).all<T>();
  return result.results ?? [];
}

async function run(env: Env, sql: string, ...params: unknown[]): Promise<void> {
  await env.DB.prepare(sql).bind(...params).run();
}

let schemaPromise: Promise<void> | undefined;

async function ensureSchema(env: Env) {
  schemaPromise ??= (async () => {
    const statements = schemaSql
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const statement of statements) {
      await env.DB.prepare(statement).run();
    }
    for (const zone of ZONES) {
      await run(
        env,
        'INSERT INTO zones (id, name, zone_group, sort) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, zone_group = excluded.zone_group, sort = excluded.sort',
        zone.id,
        zone.name,
        zone.group,
        zone.sort,
      );
    }
  })();
  return schemaPromise;
}

// ---------- auth ----------

let auth: FreebuffAuth | undefined;
let app: ((request: Request, env: Env) => Promise<Response>) | undefined;

function setup(env: Env) {
  auth ??= createFreebuffAuth({
    clientId: env.FREEBUFF_CLIENT_ID,
    issuer: env.FREEBUFF_ISSUER,
    baseUrl: env.APP_ORIGIN,
    allowInsecureLocalhost: /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(env.APP_ORIGIN),
  });
  const signedIn = auth;

  app ??= signedIn.wrap(async (request: Request, workerEnv: Env) => {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return handleApi(request, workerEnv, url, signedIn);
    }
    const response = await workerEnv.ASSETS.fetch(request);
    if (response.status === 404 && (request.method === 'GET' || request.method === 'HEAD')) {
      const fallback = new URL(request.url);
      fallback.pathname = '/index.html';
      return withSecurityHeaders(await workerEnv.ASSETS.fetch(new Request(fallback, request)));
    }
    return withSecurityHeaders(response);
  });

  return app;
}

async function currentProfile(env: Env, user: { sub: string; email?: string; name?: string }): Promise<Profile> {
  const existing = await one<Profile>(env, 'SELECT id, email, full_name, role FROM profiles WHERE id = ?', user.sub);
  if (existing) return existing;

  const email = (user.email ?? '').toLowerCase();
  const allowList = (env.STAFF_EMAILS ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);

  let role: 'owner' | 'staff' = 'owner';
  if (allowList.length > 0) {
    role = allowList.includes(email) ? 'staff' : 'owner';
  } else {
    // Bootstrap: the first account to sign in runs the desk. No other account can change a role.
    const staffCount = await one<{ n: number }>(env, "SELECT COUNT(*) AS n FROM profiles WHERE role = 'staff'");
    role = (staffCount?.n ?? 0) === 0 ? 'staff' : 'owner';
  }

  await run(
    env,
    'INSERT INTO profiles (id, email, full_name, role, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING',
    user.sub,
    email || null,
    user.name ?? null,
    role,
    nowIso(),
  );
  return { id: user.sub, email: email || null, full_name: user.name ?? null, role };
}

function guardMutation(request: Request, env: Env) {
  if (request.method === 'GET' || request.method === 'HEAD') return null;
  if (!isSameOriginRequest(request, env.APP_ORIGIN)) return fail(403, 'Cross-origin request refused');
  return null;
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (text.length > BODY_LIMIT) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function text(value: unknown, max = 400): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function optional(value: unknown, max = 120): string | null {
  const clean = text(value, max);
  return clean.length ? clean : null;
}

function iso(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return null;
  return new Date(time).toISOString();
}

function audit(
  env: Env,
  actorId: string,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown>,
) {
  return run(
    env,
    'INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    uid(),
    actorId,
    action,
    entityType,
    entityId,
    JSON.stringify(details),
    nowIso(),
  );
}

async function nextRef(env: Env, prefix: 'LR' | 'FI') {
  await run(env, 'INSERT INTO counters (key, value) VALUES (?, 0) ON CONFLICT(key) DO NOTHING', prefix);
  const row = await one<{ value: number }>(env, 'UPDATE counters SET value = value + 1 WHERE key = ? RETURNING value', prefix);
  return `${prefix}-${String(row?.value ?? 1).padStart(4, '0')}`;
}

async function zoneList(env: Env): Promise<ZoneInfo[]> {
  return many<ZoneInfo>(env, 'SELECT id, zone_group AS zoneGroup FROM zones ORDER BY sort');
}

// ---------- matching ----------

interface LostRow {
  id: string;
  ref_code: string;
  owner_id: string;
  category: string;
  title: string;
  description: string;
  brand: string | null;
  color: string | null;
  zone_id: string;
  lost_at: string;
  private_details: string | null;
  status: string;
  created_at: string;
  is_demo: number;
}

interface FoundRow {
  id: string;
  ref_code: string;
  logged_by: string;
  category: string;
  title: string;
  description: string;
  brand: string | null;
  color: string | null;
  zone_id: string;
  found_at: string;
  storage_location: string | null;
  status: string;
  created_at: string;
  is_demo: number;
}

function toLostItem(row: LostRow): MatchItem {
  return {
    id: row.id,
    category: row.category,
    title: row.title,
    description: row.description ?? '',
    brand: row.brand,
    color: row.color,
    zoneId: row.zone_id,
    at: row.lost_at,
  };
}

function toFoundItem(row: FoundRow): MatchItem {
  return {
    id: row.id,
    category: row.category,
    title: row.title,
    description: row.description ?? '',
    brand: row.brand,
    color: row.color,
    zoneId: row.zone_id,
    at: row.found_at,
  };
}

async function storePair(
  env: Env,
  lost: LostRow,
  found: FoundRow,
  zones: ZoneInfo[],
): Promise<void> {
  const result = scorePair(toLostItem(lost), toFoundItem(found), zones);
  const existing = await one<{ status: string }>(
    env,
    'SELECT status FROM matches WHERE lost_report_id = ? AND found_item_id = ?',
    lost.id,
    found.id,
  );

  if (!result || result.score < 30) {
    // A pair that always existed but fell below 30 is removed, unless staff reviewed it.
    if (existing && existing.status === 'candidate') {
      await run(
        env,
        "DELETE FROM matches WHERE lost_report_id = ? AND found_item_id = ? AND status = 'candidate'",
        lost.id,
        found.id,
      );
    }
    return;
  }

  const reasons = JSON.stringify({
    score: result.score,
    band: result.band,
    activeSignals: result.activeSignals,
    caps: result.caps,
    signals: result.reasons,
  });

  if (!existing) {
    await run(
      env,
      "INSERT INTO matches (id, lost_report_id, found_item_id, score, reasons, status, created_at) VALUES (?, ?, ?, ?, ?, 'candidate', ?) ON CONFLICT(lost_report_id, found_item_id) DO NOTHING",
      uid(),
      lost.id,
      found.id,
      result.score,
      reasons,
      nowIso(),
    );
    return;
  }

  await run(
    env,
    "UPDATE matches SET score = ?, reasons = ? WHERE lost_report_id = ? AND found_item_id = ? AND status = 'candidate'",
    result.score,
    reasons,
    lost.id,
    found.id,
  );
}

async function matchForLost(env: Env, lostId: string) {
  const lost = await one<LostRow>(env, 'SELECT * FROM lost_reports WHERE id = ?', lostId);
  if (!lost) return;
  const zones = await zoneList(env);
  const foundItems = await many<FoundRow>(env, "SELECT * FROM found_items WHERE status = 'in_storage'");
  for (const found of foundItems) await storePair(env, lost, found, zones);
  await run(
    env,
    'DELETE FROM matches WHERE lost_report_id = ? AND status = ? AND score < 30',
    lostId,
    'candidate',
  );
}

async function matchForFound(env: Env, foundId: string) {
  const found = await one<FoundRow>(env, 'SELECT * FROM found_items WHERE id = ?', foundId);
  if (!found || found.status !== 'in_storage') return;
  const zones = await zoneList(env);
  const lostReports = await many<LostRow>(env, "SELECT * FROM lost_reports WHERE status IN ('open', 'in_review')");
  for (const lost of lostReports) await storePair(env, lost, found, zones);
  await run(
    env,
    'DELETE FROM matches WHERE found_item_id = ? AND status = ? AND score < 30',
    foundId,
    'candidate',
  );
}

// ---------- photos ----------

function parsePhoto(value: unknown): { bytes: Uint8Array; type: string; base64: string; error?: string } | null {
  if (typeof value !== 'string' || !value) return null;
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(value);
  if (!match) return { bytes: new Uint8Array(), type: '', base64: '', error: 'Photo must be a JPEG, PNG or WebP image.' };
  const base64 = match[2];
  const binary = atob(base64);
  if (binary.length > PHOTO_LIMIT) {
    return { bytes: new Uint8Array(), type: match[1], base64: '', error: 'Photo is larger than 5 MB. Use a smaller image.' };
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return { bytes, type: match[1], base64 };
}

async function sha256(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// ---------- API ----------

// Exported for the API check script. It still needs a signed-in user: auth is at the caller.
export async function handleApi(
  request: Request,
  env: Env,
  url: URL,
  signedIn: FreebuffAuth,
): Promise<Response> {
  await ensureSchema(env);

  const user = await signedIn.getUser(request);
  if (!user) return fail(401, 'Sign in required');

  const guard = guardMutation(request, env);
  if (guard) return guard;

  const profile = await currentProfile(env, user);
  const isStaff = profile.role === 'staff';
  const path = url.pathname;
  const method = request.method;

  if (method !== 'GET' && method !== 'HEAD' && rateLimited(`write:${profile.id}`, WRITE_LIMIT)) return tooMany();

  if (path === '/api/me' && method === 'GET') {
    return json({
      user: { name: user.name ?? null, email: user.email ?? null, picture: user.picture ?? null },
      role: profile.role,
      zones: await many(env, 'SELECT id, name, zone_group AS zoneGroup FROM zones ORDER BY sort'),
      venueTimezone: env.VENUE_TIMEZONE || 'Asia/Kolkata',
      deskName: env.DESK_NAME || 'Lost & Found desk',
      visionEnabled: visionConfig(env).enabled,
      staffAllowList: Boolean(env.STAFF_EMAILS),
    });
  }

  // ----- owner: lost reports -----
  if (path === '/api/lost-reports' && method === 'GET') {
    const rows = isStaff
      ? await many<LostRow>(env, 'SELECT * FROM lost_reports ORDER BY created_at DESC LIMIT 300')
      : await many<LostRow>(env, 'SELECT * FROM lost_reports WHERE owner_id = ? ORDER BY created_at DESC LIMIT 100', profile.id);
    return json({ reports: rows });
  }

  if (path === '/api/lost-reports' && method === 'POST') {
    const body = await readJson(request);
    if (!body) return fail(400, 'Could not read the form data.');

    const category = text(body.category, 40);
    const title = text(body.title, 120);
    const description = text(body.description, 1000);
    const brand = optional(body.brand, 60);
    const color = optional(body.color, 40);
    const zoneId = text(body.zoneId, 60);
    const lostAt = iso(body.lostAt);
    const privateDetails = optional(body.privateDetails, 1000);
    const consent = body.consent === true;

    const fields: Record<string, string> = {};
    if (!isCategory(category)) fields.category = 'Pick a category.';
    if (title.length < 3) fields.title = 'Give the item a short title (at least 3 characters).';
    if (!zoneId) fields.zoneId = 'Pick the zone where you lost the item.';
    if (!lostAt) fields.lostAt = 'Give the approximate date and time you lost it.';
    if (!consent) fields.consent = 'Tick the consent box to save the report.';
    if (Object.keys(fields).length) return json({ error: 'Check the highlighted fields.', fields }, 400);

    const zone = await one<{ id: string }>(env, 'SELECT id FROM zones WHERE id = ?', zoneId);
    if (!zone) return json({ error: 'Check the highlighted fields.', fields: { zoneId: 'Unknown zone.' } }, 400);

    const recent = await one<{ n: number }>(
      env,
      'SELECT COUNT(*) AS n FROM lost_reports WHERE owner_id = ? AND created_at > ?',
      profile.id,
      new Date(Date.now() - 86_400_000).toISOString(),
    );
    if ((recent?.n ?? 0) >= 10) return fail(429, 'You reached the limit of 10 reports in 24 hours. Contact the desk.');

    const id = uid();
    const refCode = await nextRef(env, 'LR');
    await run(
      env,
      'INSERT INTO lost_reports (id, ref_code, owner_id, category, title, description, brand, color, zone_id, lost_at, private_details, status, created_at, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)',
      id,
      refCode,
      profile.id,
      category,
      title,
      description,
      brand,
      color,
      zoneId,
      lostAt,
      privateDetails,
      'open',
      nowIso(),
    );
    await audit(env, profile.id, 'lost_report.created', 'lost_report', id, { refCode, category });
    await matchForLost(env, id);

    const created = await one<LostRow>(env, 'SELECT * FROM lost_reports WHERE id = ?', id);
    return json({ report: created }, 201);
  }

  const lostMatch = /^\/api\/lost-reports\/([\w-]+)$/.exec(path);
  if (lostMatch) {
    const id = lostMatch[1];
    const report = await one<LostRow>(env, 'SELECT * FROM lost_reports WHERE id = ?', id);
    if (!report) return fail(404, 'Report not found.');
    if (!isStaff && report.owner_id !== profile.id) return fail(403, 'This report belongs to another owner.');

    if (method === 'GET') {
      const matches = isStaff
        ? await many<{ id: string; score: number; status: string }>(
            env,
            'SELECT id, score, status FROM matches WHERE lost_report_id = ? ORDER BY score DESC',
            id,
          )
        : [];
      return json({ report, matches });
    }

    if (method === 'PATCH') {
      const body = await readJson(request);
      if (!body) return fail(400, 'Could not read the form data.');

      if (body.close === true) {
        if (!isStaff && report.status === 'returned') return fail(409, 'This report is already returned.');
        await run(env, "UPDATE lost_reports SET status = 'closed' WHERE id = ?", id);
        await run(env, "UPDATE matches SET status = 'dismissed' WHERE lost_report_id = ? AND status = 'candidate'", id);
        await audit(env, profile.id, 'lost_report.closed', 'lost_report', id, { refCode: report.ref_code });
        const closed = await one<LostRow>(env, 'SELECT * FROM lost_reports WHERE id = ?', id);
        return json({ report: closed });
      }

      if (!['open', 'in_review'].includes(report.status)) {
        return fail(409, 'You can only edit an open report.');
      }

      const category = text(body.category ?? report.category, 40);
      const title = text(body.title ?? report.title, 120);
      const description = text(body.description ?? report.description, 1000);
      const brand = optional(body.brand ?? report.brand, 60);
      const color = optional(body.color ?? report.color, 40);
      const zoneId = text(body.zoneId ?? report.zone_id, 60);
      const lostAt = iso(body.lostAt ?? report.lost_at);
      const privateDetails = optional(body.privateDetails ?? report.private_details, 1000);

      const fields: Record<string, string> = {};
      if (!isCategory(category)) fields.category = 'Pick a category.';
      if (title.length < 3) fields.title = 'Give the item a short title (at least 3 characters).';
      if (!zoneId) fields.zoneId = 'Pick a zone.';
      if (!lostAt) fields.lostAt = 'Give the approximate date and time you lost it.';
      if (Object.keys(fields).length) return json({ error: 'Check the highlighted fields.', fields }, 400);

      await run(
        env,
        'UPDATE lost_reports SET category = ?, title = ?, description = ?, brand = ?, color = ?, zone_id = ?, lost_at = ?, private_details = ? WHERE id = ?',
        category,
        title,
        description,
        brand,
        color,
        zoneId,
        lostAt,
        privateDetails,
        id,
      );
      await audit(env, profile.id, 'lost_report.updated', 'lost_report', id, { refCode: report.ref_code });
      await matchForLost(env, id);
      const updated = await one<LostRow>(env, 'SELECT * FROM lost_reports WHERE id = ?', id);
      return json({ report: updated });
    }

    return fail(405, 'Method not allowed');
  }

  // ----- owner: notifications -----
  if (path === '/api/notifications' && method === 'GET') {
    const rows = await many(
      env,
      'SELECT id, type, body, match_id AS matchId, read, created_at AS createdAt FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50',
      profile.id,
    );
    return json({ notifications: rows });
  }

  if (path === '/api/notifications/read-all' && method === 'POST') {
    await run(env, 'UPDATE notifications SET read = 1 WHERE user_id = ? AND read = 0', profile.id);
    return json({ ok: true });
  }

  // ----- owner: public found items view -----
  if (path === '/api/public/found' && method === 'GET') {
    const category = text(url.searchParams.get('category') ?? '', 40);
    const zoneId = text(url.searchParams.get('zone') ?? '', 60);
    const clauses = ["f.status = 'in_storage'"];
    const params: unknown[] = [];
    if (isCategory(category)) {
      clauses.push('f.category = ?');
      params.push(category);
    }
    if (zoneId) {
      clauses.push('f.zone_id = ?');
      params.push(zoneId);
    }
    const rows = await many<{ ref_code: string; category: string; zone_name: string; found_date: string; color: string | null; status: string }>(
      env,
      `SELECT f.ref_code, f.category, z.name AS zone_name, substr(f.found_at, 1, 10) AS found_date, f.color, f.status
       FROM found_items f JOIN zones z ON z.id = f.zone_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY f.found_at DESC LIMIT 100`,
      ...params,
    );
    return json({
      items: rows.map((row) => ({
        refCode: row.ref_code,
        category: row.category,
        zoneName: row.zone_name,
        foundDate: row.found_date,
        status: row.status,
        color: isSensitive(row.category) ? null : row.color,
      })),
    });
  }

  // ----- staff only from here -----
  if (!isStaff) return fail(403, 'This is a desk staff feature.');

  if (path === '/api/found-items' && method === 'POST') {
    const body = await readJson(request);
    if (!body) return fail(400, 'Could not read the form data.');

    const quickLog = body.quickLog === true;
    const category = text(body.category, 40);
    const zoneId = text(body.zoneId, 60);
    const foundAt = iso(body.foundAt);
    const fields: Record<string, string> = {};
    if (!isCategory(category)) fields.category = 'Pick a category.';
    if (!zoneId) fields.zoneId = 'Pick the zone where it was found.';
    if (!foundAt) fields.foundAt = 'Give the date and time it was found.';

    const titleInput = text(body.title, 120);
    const title = quickLog ? `${categoryLabel(category)} (quick log)` : titleInput;
    if (!quickLog && titleInput.length < 3) fields.title = 'Give the item a short title (at least 3 characters).';
    if (Object.keys(fields).length) return json({ error: 'Check the highlighted fields.', fields }, 400);

    const zone = await one<{ id: string }>(env, 'SELECT id FROM zones WHERE id = ?', zoneId);
    if (!zone) return json({ error: 'Check the highlighted fields.', fields: { zoneId: 'Unknown zone.' } }, 400);

    const photo = parsePhoto(body.photo);
    if (photo?.error) return fail(400, photo.error);
    if (photo && isSensitive(category)) {
      return fail(400, 'Do not photograph IDs, wallets or documents. Log category, zone and storage location only.');
    }

    const description = quickLog ? '' : text(body.description, 1000);
    const brand = quickLog ? null : optional(body.brand, 60);
    const color = quickLog ? null : optional(body.color, 40);
    const storageLocation = quickLog ? '' : text(body.storageLocation, 120);
    const privateNotes = quickLog ? '' : text(body.privateNotes, 1000);

    const id = uid();
    const refCode = await nextRef(env, 'FI');
    const photoHash = photo ? await sha256(photo.bytes) : null;

    await run(
      env,
      'INSERT INTO found_items (id, ref_code, logged_by, category, title, description, brand, color, zone_id, found_at, storage_location, photo_data, photo_type, photo_hash, ai_suggested, quick_log, status, created_at, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)',
      id,
      refCode,
      profile.id,
      category,
      title,
      description,
      brand,
      color,
      zoneId,
      foundAt,
      storageLocation || null,
      photo?.base64 ?? null,
      photo?.type ?? null,
      photoHash,
      body.aiSuggested === true ? 1 : 0,
      quickLog ? 1 : 0,
      'in_storage',
      nowIso(),
    );
    if (privateNotes) {
      await run(env, 'INSERT INTO found_private_notes (found_item_id, notes) VALUES (?, ?)', id, privateNotes);
    }
    await audit(env, profile.id, 'found_item.logged', 'found_item', id, {
      refCode,
      category,
      quickLog,
      hasPhoto: Boolean(photo),
    });
    await matchForFound(env, id);

    const created = await one<FoundRow & { photo_data?: string; photo_type?: string }>(
      env,
      'SELECT * FROM found_items WHERE id = ?',
      id,
    );
    return json({ item: created ? { ...created, photo_data: undefined, photo_type: undefined } : null, refCode }, 201);
  }

  if (path === '/api/found-items' && method === 'GET') {
    const q = text(url.searchParams.get('q') ?? '', 80);
    const category = text(url.searchParams.get('category') ?? '', 40);
    const zoneId = text(url.searchParams.get('zone') ?? '', 60);
    const status = text(url.searchParams.get('status') ?? '', 40);
    const from = text(url.searchParams.get('from') ?? '', 20);
    const to = text(url.searchParams.get('to') ?? '', 20);

    const clauses: string[] = ['1 = 1'];
    const params: unknown[] = [];
    if (q) {
      clauses.push('(f.title LIKE ? OR f.description LIKE ? OR f.ref_code LIKE ? OR f.brand LIKE ?)');
      const like = `%${q}%`;
      params.push(like, like, like, like);
    }
    if (isCategory(category)) {
      clauses.push('f.category = ?');
      params.push(category);
    }
    if (zoneId) {
      clauses.push('f.zone_id = ?');
      params.push(zoneId);
    }
    if (status) {
      clauses.push('f.status = ?');
      params.push(status);
    }
    if (from) {
      clauses.push('f.found_at >= ?');
      params.push(new Date(`${from}T00:00:00Z`).toISOString());
    }
    if (to) {
      clauses.push('f.found_at <= ?');
      params.push(new Date(`${to}T23:59:59Z`).toISOString());
    }

    const rows = await many<Record<string, unknown>>(
      env,
      `SELECT f.id, f.ref_code, f.category, f.title, f.brand, f.color, f.found_at, f.status, f.storage_location, f.quick_log, f.ai_suggested, f.is_demo, f.photo_data IS NOT NULL AS has_photo, z.name AS zone_name
       FROM found_items f JOIN zones z ON z.id = f.zone_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY f.found_at DESC LIMIT 200`,
      ...params,
    );
    return json({ items: rows, count: rows.length });
  }

  const foundIdMatch = /^\/api\/found-items\/([\w-]+)$/.exec(path);
  if (foundIdMatch && method === 'GET') {
    const id = foundIdMatch[1];
    const item = await one<Record<string, unknown>>(
      env,
      'SELECT f.*, z.name AS zone_name FROM found_items f JOIN zones z ON z.id = f.zone_id WHERE f.id = ?',
      id,
    );
    if (!item) return fail(404, 'Found item not found.');
    const note = await one<{ notes: string }>(env, 'SELECT notes FROM found_private_notes WHERE found_item_id = ?', id);
    const photoData = item.photo_data;
    return json({
      item: { ...item, photo_data: undefined, photo_type: undefined, hasPhoto: Boolean(photoData) },
      privateNotes: note?.notes ?? '',
      photoUrl: photoData ? `/api/found-items/${id}/photo` : null,
    });
  }

  const photoMatch = /^\/api\/found-items\/([\w-]+)\/photo$/.exec(path);
  if (photoMatch && method === 'GET') {
    const row = await one<{ photo_data: string | null; photo_type: string | null }>(
      env,
      'SELECT photo_data, photo_type FROM found_items WHERE id = ?',
      photoMatch[1],
    );
    if (!row?.photo_data || !row.photo_type) return fail(404, 'No photo for this item.');
    const binary = atob(row.photo_data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Response(bytes, {
      headers: { 'content-type': row.photo_type, 'cache-control': 'private, no-store' },
    });
  }

  if (path === '/api/matches' && method === 'GET') {
    const status = text(url.searchParams.get('status') ?? 'candidate', 30);
    const rows = await many<Record<string, unknown>>(
      env,
      `SELECT m.id, m.score, m.reasons, m.status, m.created_at,
              l.id AS l_id, l.ref_code AS l_ref, l.category AS l_category, l.title AS l_title,
              l.brand AS l_brand, l.color AS l_color, l.lost_at AS l_at, l.zone_id AS l_zone, l.owner_id AS l_owner,
              f.id AS f_id, f.ref_code AS f_ref, f.title AS f_title, f.brand AS f_brand, f.color AS f_color,
              f.found_at AS f_at, f.zone_id AS f_zone, f.status AS f_status, f.storage_location AS f_storage,
              f.photo_data IS NOT NULL AS f_has_photo,
              zl.name AS l_zone_name, zf.name AS f_zone_name
       FROM matches m
       JOIN lost_reports l ON l.id = m.lost_report_id
       JOIN found_items f ON f.id = m.found_item_id
       JOIN zones zl ON zl.id = l.zone_id
       JOIN zones zf ON zf.id = f.zone_id
       WHERE m.status = ?
       ORDER BY m.score DESC, m.created_at DESC LIMIT 200`,
      status,
    );
    return json({
      matches: rows.map((row) => ({
        id: row.id,
        score: row.score,
        reasons: JSON.parse(String(row.reasons ?? '{}')),
        status: row.status,
        createdAt: row.created_at,
        lost: {
          id: row.l_id,
          refCode: row.l_ref,
          category: row.l_category,
          title: row.l_title,
          brand: row.l_brand,
          color: row.l_color,
          lostAt: row.l_at,
          zoneId: row.l_zone,
          zoneName: row.l_zone_name,
        },
        found: {
          id: row.f_id,
          refCode: row.f_ref,
          title: row.f_title,
          brand: row.f_brand,
          color: row.f_color,
          foundAt: row.f_at,
          zoneId: row.f_zone,
          zoneName: row.f_zone_name,
          status: row.f_status,
          storageLocation: row.f_storage,
          hasPhoto: Boolean(row.f_has_photo),
        },
      })),
    });
  }

  const caseMatch = /^\/api\/cases\/([\w-]+)$/.exec(path);
  if (caseMatch && method === 'GET') {
    const id = caseMatch[1];
    const row = await one<Record<string, unknown>>(
      env,
      `SELECT m.*, l.category AS l_category, l.title AS l_title, l.description AS l_description,
              l.brand AS l_brand, l.color AS l_color, l.lost_at AS l_lost_at, l.ref_code AS l_ref,
              l.private_details AS l_private, l.owner_id AS l_owner, l.status AS l_status,
              f.title AS f_title, f.description AS f_description, f.brand AS f_brand, f.color AS f_color,
              f.found_at AS f_found_at, f.ref_code AS f_ref, f.storage_location AS f_storage,
              f.status AS f_status, f.photo_data IS NOT NULL AS f_has_photo, f.quick_log AS f_quick,
              zl.name AS l_zone_name, zf.name AS f_zone_name
       FROM matches m
       JOIN lost_reports l ON l.id = m.lost_report_id
       JOIN found_items f ON f.id = m.found_item_id
       JOIN zones zl ON zl.id = l.zone_id
       JOIN zones zf ON zf.id = f.zone_id
       WHERE m.id = ?`,
      id,
    );
    if (!row) return fail(404, 'Case not found.');
    const note = await one<{ notes: string }>(
      env,
      'SELECT notes FROM found_private_notes WHERE found_item_id = ?',
      row.found_item_id,
    );
    const handover = await one<Record<string, unknown>>(
      env,
      'SELECT * FROM handovers WHERE match_id = ?',
      id,
    );
    const history = await many<Record<string, unknown>>(
      env,
      'SELECT id, action, actor_id AS actorId, details, created_at AS createdAt FROM audit_logs WHERE entity_type = ? AND entity_id = ? ORDER BY created_at ASC',
      'match',
      id,
    );
    return json({
      match: {
        id: row.id,
        score: row.score,
        reasons: JSON.parse(String(row.reasons ?? '{}')),
        status: row.status,
        notes: row.notes,
        reviewedBy: row.reviewed_by,
        reviewedAt: row.reviewed_at,
        createdAt: row.created_at,
      },
      lost: {
        id: row.lost_report_id,
        refCode: row.l_ref,
        category: row.l_category,
        title: row.l_title,
        description: row.l_description,
        brand: row.l_brand,
        color: row.l_color,
        lostAt: row.l_lost_at,
        privateDetails: row.l_private,
        status: row.l_status,
        zoneName: row.l_zone_name,
      },
      found: {
        id: row.found_item_id,
        refCode: row.f_ref,
        title: row.f_title,
        description: row.f_description,
        brand: row.f_brand,
        color: row.f_color,
        foundAt: row.f_found_at,
        storageLocation: row.f_storage,
        status: row.f_status,
        zoneName: row.f_zone_name,
        quickLog: Boolean(row.f_quick),
      },
      privateNotes: note?.notes ?? '',
      photoUrl: row.f_has_photo ? `/api/found-items/${row.found_item_id}/photo` : null,
      handover,
      history,
    });
  }

  const transitionMatch = /^\/api\/matches\/([\w-]+)\/transition$/.exec(path);
  if (transitionMatch && method === 'POST') {
    const id = transitionMatch[1];
    const body = await readJson(request);
    if (!body) return fail(400, 'Could not read the request.');
    const action = text(body.action, 30) as CaseAction;

    const match = await one<{ id: string; lost_report_id: string; found_item_id: string; status: MatchStatus; notes: string | null }>(
      env,
      'SELECT id, lost_report_id, found_item_id, status, notes FROM matches WHERE id = ?',
      id,
    );
    if (!match) return fail(404, 'Case not found.');

    const found = await one<{ id: string; status: string; storage_location: string | null; ref_code: string; category: string }>(
      env,
      'SELECT id, status, storage_location, ref_code, category FROM found_items WHERE id = ?',
      match.found_item_id,
    );
    const lost = await one<{ id: string; status: string; owner_id: string; ref_code: string; category: string }>(
      env,
      'SELECT id, status, owner_id, ref_code, category FROM lost_reports WHERE id = ?',
      match.lost_report_id,
    );
    if (!found || !lost) return fail(409, 'The report or found item for this case is missing.');

    const note = text(body.note, 1000);
    const pickupWindow = text(body.pickupWindow, 200);
    const handoverInput = (body.handover ?? {}) as Record<string, unknown>;
    const handoverName = text(handoverInput.handedToName, 120);
    const wantHandover = action === 'return';

    if (wantHandover && !handoverName) {
      return fail(400, 'Enter the name of the person who collected the item.');
    }

    if (action === 'start_review') {
      const other = await one<{ n: number }>(
        env,
        `SELECT COUNT(*) AS n FROM matches WHERE found_item_id = ? AND id <> ? AND status IN (${ACTIVE_MATCH_STATUSES.map(() => '?').join(',')})`,
        match.found_item_id,
        id,
        ...ACTIVE_MATCH_STATUSES,
      );
      if ((other?.n ?? 0) > 0) {
        return fail(409, 'Another claim is already active for this found item. Finish that case first.');
      }
    }

    const result = transition(
      {
        status: match.status,
        foundStatus: found.status as never,
        note,
        pickupWindow,
        handover: wantHandover,
      },
      action,
    );
    if (!result.ok) return fail(409, result.error);

    const stamp = nowIso();
    await run(
      env,
      'UPDATE matches SET status = ?, reviewed_by = ?, reviewed_at = ?, notes = ? WHERE id = ?',
      result.match,
      profile.id,
      stamp,
      note || match.notes,
      id,
    );
    await run(env, 'UPDATE found_items SET status = ? WHERE id = ?', result.found, found.id);
    await run(env, 'UPDATE lost_reports SET status = ? WHERE id = ?', result.lost, lost.id);

    if (result.match === 'verified' || result.match === 'returned') {
      // One item, one active claim. Unreviewed pairs for the same item are no longer useful.
      await run(
        env,
        "UPDATE matches SET status = 'dismissed' WHERE found_item_id = ? AND id <> ? AND status = 'candidate'",
        found.id,
        id,
      );
      await run(
        env,
        "UPDATE matches SET status = 'dismissed' WHERE lost_report_id = ? AND id <> ? AND status = 'candidate'",
        lost.id,
        id,
      );
    }

    if (wantHandover) {
      await run(
        env,
        'INSERT INTO handovers (id, match_id, handed_by, handed_to_name, id_checked, handed_at, notes) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(match_id) DO NOTHING',
        uid(),
        id,
        profile.id,
        handoverName,
        handoverInput.idChecked === true ? 1 : 0,
        stamp,
        text(handoverInput.notes, 500) || null,
      );
    }

    const desk = env.DESK_NAME || 'Lost & Found desk';
    if (action === 'start_review') {
      await run(
        env,
        'INSERT INTO notifications (id, user_id, type, body, match_id, read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?) ON CONFLICT(user_id, match_id, type) DO NOTHING',
        uid(),
        lost.owner_id,
        'match_review',
        `${lost.ref_code}: the desk is checking a possible item for your report. Category: ${categoryLabel(lost.category)}. Bring a photo ID to ${desk}.`,
        id,
        stamp,
      );
    }
    if (action === 'ready_for_pickup') {
      await run(
        env,
        'INSERT INTO notifications (id, user_id, type, body, match_id, read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?) ON CONFLICT(user_id, match_id, type) DO NOTHING',
        uid(),
        lost.owner_id,
        'ready_for_pickup',
        `${lost.ref_code}: your item is ready for pickup. Category: ${categoryLabel(lost.category)}. Collect it at ${desk}, ${pickupWindow}. Bring a photo ID.`,
        id,
        stamp,
      );
    }
    if (action === 'return') {
      await run(
        env,
        'INSERT INTO notifications (id, user_id, type, body, match_id, read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?) ON CONFLICT(user_id, match_id, type) DO NOTHING',
        uid(),
        lost.owner_id,
        'returned',
        `${lost.ref_code}: the handover is recorded at ${desk}. Category: ${categoryLabel(lost.category)}. The case is closed.`,
        id,
        stamp,
      );
    }

    await audit(env, profile.id, `match.${action}`, 'match', id, {
      from: match.status,
      to: result.match,
      note: note || null,
      handover: wantHandover ? { name: handoverName, idChecked: handoverInput.idChecked === true } : undefined,
    });

    return json({ ok: true, message: result.message, status: result.match });
  }

  if (path === '/api/dashboard' && method === 'GET') {
    const includeDemo = url.searchParams.get('includeDemo') === '1';
    const demoClause = includeDemo ? '1 = 1' : 'is_demo = 0';

    const logged = await one<{ n: number }>(env, `SELECT COUNT(*) AS n FROM found_items WHERE ${demoClause}`);
    const returned = await one<{ n: number }>(env, `SELECT COUNT(*) AS n FROM found_items WHERE ${demoClause} AND status = 'returned'`);
    const inStorage = await one<{ n: number }>(env, `SELECT COUNT(*) AS n FROM found_items WHERE ${demoClause} AND status = 'in_storage'`);
    const openLost = await one<{ n: number }>(env, `SELECT COUNT(*) AS n FROM lost_reports WHERE ${demoClause} AND status IN ('open', 'in_review')`);
    const openCases = await one<{ n: number }>(env, `SELECT COUNT(*) AS n FROM matches WHERE status IN ('in_review', 'verified')`);

    const durationFilter = includeDemo ? '1 = 1' : 'fi.is_demo = 0';
    const durations = await many<{ hrs: number }>(
      env,
      `SELECT (julianday(h.handed_at) - julianday(fi.created_at)) * 24 AS hrs
       FROM handovers h
       JOIN matches m ON m.id = h.match_id
       JOIN found_items fi ON fi.id = m.found_item_id
       WHERE ${durationFilter}`,
    );
    const sorted = durations.map((d) => d.hrs).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
    let median: number | null = null;
    if (sorted.length > 0) {
      const mid = Math.floor(sorted.length / 2);
      median = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
    }

    const demoItems = await one<{ n: number }>(env, 'SELECT COUNT(*) AS n FROM found_items WHERE is_demo = 1');

    const loggedCount = logged?.n ?? 0;
    const returnedCount = returned?.n ?? 0;

    return json({
      itemsLogged: loggedCount,
      itemsReturned: returnedCount,
      returnRate: loggedCount === 0 ? 0 : Math.round((returnedCount / loggedCount) * 1000) / 10,
      medianHours: median === null ? null : Math.round(median * 10) / 10,
      inStorage: inStorage?.n ?? 0,
      openLost: openLost?.n ?? 0,
      openCases: openCases?.n ?? 0,
      demoItems: demoItems?.n ?? 0,
      includesDemo: includeDemo,
    });
  }

  if (path === '/api/audit' && method === 'GET') {
    const rows = await many<Record<string, unknown>>(
      env,
      `SELECT a.id, a.action, a.entity_type, a.entity_id, a.details, a.created_at, p.full_name AS actor_name, p.email AS actor_email
       FROM audit_logs a LEFT JOIN profiles p ON p.id = a.actor_id
       ORDER BY a.created_at DESC LIMIT 100`,
    );
    return json({ entries: rows });
  }

  if (path === '/api/demo/seed' && method === 'POST') {
    const stamp = nowIso();
    const userId = profile.id;

    // Reset only demo rows first so repeated clicks do not duplicate.
    const demoMatches = await many<{ id: string }>(env, 'SELECT id FROM matches WHERE lost_report_id LIKE ?', 'demo-%');
    for (const m of demoMatches) {
      await run(env, 'DELETE FROM handovers WHERE match_id = ?', m.id);
      await run(env, 'DELETE FROM notifications WHERE match_id = ?', m.id);
    }
    await run(env, 'DELETE FROM matches WHERE lost_report_id LIKE ?', 'demo-%');
    await run(env, 'DELETE FROM found_private_notes WHERE found_item_id LIKE ?', 'demo-%');
    await run(env, 'DELETE FROM found_items WHERE id LIKE ?', 'demo-%');
    await run(env, 'DELETE FROM lost_reports WHERE id LIKE ?', 'demo-%');

    const found = [
      {
        id: 'demo-found-laptop',
        ref: 'FI-9001',
        category: 'electronics',
        title: 'Black Lenovo ThinkPad laptop',
        description: 'Black Lenovo ThinkPad laptop in a black sleeve with a charger.',
        brand: 'Lenovo',
        color: 'Black',
        zone: 'z-library',
        foundAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
        storage: 'Shelf A, box 3',
        notes: 'Red panda sticker on the lid. Serial ends 4471.',
        photo: false,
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
        foundAt: new Date(Date.now() - 5 * 3_600_000).toISOString(),
        storage: 'Shelf B, box 1',
        notes: 'Dented corner on the right.',
        photo: false,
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
        foundAt: new Date(Date.now() - 26 * 3_600_000).toISOString(),
        storage: 'Locked drawer 2',
        notes: 'Two cards inside and a bus pass. No cash counted.',
        photo: false,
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
        foundAt: new Date(Date.now() - 50 * 3_600_000).toISOString(),
        storage: 'Locked drawer 1',
        notes: 'Name matches the photo. No photocopy taken.',
        photo: false,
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
        foundAt: new Date(Date.now() - 8 * 3_600_000).toISOString(),
        storage: 'Shelf C, box 2',
        notes: 'Keychain with a small metal torch.',
        photo: false,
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
        foundAt: new Date(Date.now() - 12 * 3_600_000).toISOString(),
        storage: 'Locked drawer 1',
        notes: 'One blue plastic tag, number unreadable.',
        photo: false,
      },
    ];

    for (const item of found) {
      await run(
        env,
        'INSERT INTO found_items (id, ref_code, logged_by, category, title, description, brand, color, zone_id, found_at, storage_location, photo_data, photo_type, photo_hash, ai_suggested, quick_log, status, created_at, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 0, 0, ?, ?, 1)',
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
      );
      await run(env, 'INSERT INTO found_private_notes (found_item_id, notes) VALUES (?, ?)', item.id, item.notes);
    }

    const lost = [
      {
        id: 'demo-lost-lenovo',
        ref: 'LR-9001',
        category: 'electronics',
        title: 'Lenovo ThinkPad laptop',
        description: 'Black Lenovo ThinkPad in a black sleeve, with its charger.',
        brand: 'Lenovo',
        color: 'Black',
        zone: 'z-library',
        lostAt: new Date(Date.now() - 4 * 3_600_000).toISOString(),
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
        lostAt: new Date(Date.now() - 6 * 3_600_000).toISOString(),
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
        lostAt: new Date(Date.now() - 30 * 3_600_000).toISOString(),
        privateDetails: 'Small scratch on the left bud. Case has a yellow band.',
      },
    ];

    for (const report of lost) {
      await run(
        env,
        'INSERT INTO lost_reports (id, ref_code, owner_id, category, title, description, brand, color, zone_id, lost_at, private_details, status, created_at, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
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
      );
    }

    for (const report of lost) await matchForLost(env, report.id);

    await audit(env, userId, 'demo.seeded', 'demo', 'seed', { foundItems: found.length, lostReports: lost.length });
    return json({ ok: true, foundItems: found.length, lostReports: lost.length });
  }

  if (path === '/api/demo/reset' && method === 'POST') {
    const demoMatches = await many<{ id: string }>(env, 'SELECT id FROM matches WHERE lost_report_id LIKE ?', 'demo-%');
    for (const m of demoMatches) {
      await run(env, 'DELETE FROM handovers WHERE match_id = ?', m.id);
      await run(env, 'DELETE FROM notifications WHERE match_id = ?', m.id);
    }
    await run(env, 'DELETE FROM matches WHERE lost_report_id LIKE ?', 'demo-%');
    await run(env, 'DELETE FROM found_private_notes WHERE found_item_id LIKE ?', 'demo-%');
    await run(env, 'DELETE FROM found_items WHERE id LIKE ?', 'demo-%');
    await run(env, 'DELETE FROM lost_reports WHERE id LIKE ?', 'demo-%');
    await audit(env, profile.id, 'demo.reset', 'demo', 'reset', {});
    return json({ ok: true });
  }

  if (path === '/api/vision/autofill' && method === 'POST') {
    if (rateLimited(`vision:${profile.id}`, VISION_LIMIT)) return tooMany();
    const vision = visionConfig(env);
    if (!vision.enabled) {
      return json({ error: 'off', message: 'Auto-fill is off: the desk has no vision key.' }, 503);
    }
    const body = await readJson(request);
    if (!body) return fail(400, 'Could not read the request.');
    const category = text(body.category, 40);
    if (isSensitive(category)) {
      return fail(400, 'ID card, wallet and document photos are never sent to the vision model.');
    }
    const photo = parsePhoto(body.photo);
    if (!photo || photo.error) return fail(400, photo?.error ?? 'Add a photo first.');

    const base = vision.base;
    const prompt =
      'You label a photo for a lost-and-found desk. Reply with JSON only, no prose: ' +
      '{"category":"electronics|bag|book|clothing|keys|accessories|other","color":"short colour name","brand":"brand or null","short_description":"one short factual line"}';

    try {
      const response = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${vision.key}` },
        body: JSON.stringify({
          model: vision.model,
          max_tokens: 300,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: `data:${photo.type};base64,${photo.base64}` } },
              ],
            },
          ],
        }),
      });
      if (!response.ok) {
        // Say why the call failed, and say that the form still works without it.
        const outOfQuota = response.status === 402 || response.status === 429;
        const keyRejected = response.status === 401 || response.status === 403;
        const message = outOfQuota
          ? 'Auto-fill is off: the vision key has no quota left. Enter the details by hand.'
          : keyRejected
            ? 'Auto-fill is off: the vision key was rejected. Enter the details by hand.'
            : 'Auto-fill is unavailable right now. Enter the details by hand.';
        return json({ error: outOfQuota || keyRejected ? 'off' : 'failed', message }, 503);
      }
      const payload = (await response.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      const raw = payload.choices?.[0]?.message?.content ?? '';
      const cleaned = raw.replace(/```json/gi, '').replace(/```/g, '').trim();
      const parsed = JSON.parse(cleaned) as Record<string, unknown>;
      const label = text(parsed.category, 40);
      const color = optional(parsed.color, 40);
      const brand = optional(parsed.brand, 60);
      const description = text(parsed.short_description, 200);
      const safeCategory = ['electronics', 'bag', 'book', 'clothing', 'keys', 'accessories', 'other'].includes(label)
        ? label
        : 'other';
      return json({ category: safeCategory, color, brand, description, model: vision.model });
    } catch {
      return json({ error: 'failed', message: 'Auto-fill is unavailable right now. Enter details manually.' }, 502);
    }
  }

  return fail(404, 'Not found');
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return setup(env)(request, env);
  },
};
