import type { Band } from './types';

export class ApiError extends Error {
  status: number;
  fields: Record<string, string>;

  constructor(message: string, status: number, fields?: Record<string, string>) {
    super(message);
    this.status = status;
    this.fields = fields ?? {};
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: {
      accept: 'application/json',
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new ApiError(
      typeof data.error === 'string' ? data.error : `Request failed (${response.status})`,
      response.status,
      (data.fields as Record<string, string> | undefined) ?? {},
    );
  }
  return data as T;
}

export interface Zone {
  id: string;
  name: string;
  zoneGroup: string;
}

export interface Me {
  user: { name: string | null; email: string | null; picture: string | null };
  role: 'owner' | 'staff';
  zones: Zone[];
  venueTimezone: string;
  deskName: string;
  visionEnabled: boolean;
  staffAllowList: boolean;
}

export interface LostReport {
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

export interface Signal {
  signal: string;
  weight: number;
  value: number | null;
  points: number;
  note: string;
}

export interface Reasons {
  score?: number;
  band?: Band;
  activeSignals?: number;
  caps?: string[];
  signals?: Signal[];
}

export interface FoundRow {
  id: string;
  ref_code: string;
  category: string;
  title: string;
  brand: string | null;
  color: string | null;
  found_at: string;
  status: string;
  storage_location: string | null;
  quick_log: number;
  ai_suggested: number;
  is_demo: number;
  has_photo: number;
  zone_name: string;
  description?: string;
}

export interface FoundDetail {
  item: FoundRow & { description: string; logged_by: string; photo_hash: string | null };
  privateNotes: string;
  photoUrl: string | null;
}

export interface QueueMatch {
  id: string;
  score: number;
  reasons: Reasons;
  status: string;
  createdAt: string;
  lost: {
    id: string;
    refCode: string;
    category: string;
    title: string;
    brand: string | null;
    color: string | null;
    lostAt: string;
    zoneId: string;
    zoneName: string;
  };
  found: {
    id: string;
    refCode: string;
    title: string;
    brand: string | null;
    color: string | null;
    foundAt: string;
    zoneId: string;
    zoneName: string;
    status: string;
    storageLocation: string | null;
    hasPhoto: boolean;
  };
}

export interface CaseDetail {
  match: {
    id: string;
    score: number;
    reasons: Reasons;
    status: string;
    notes: string | null;
    reviewedBy: string | null;
    reviewedAt: string | null;
    createdAt: string;
  };
  lost: {
    id: string;
    refCode: string;
    category: string;
    title: string;
    description: string;
    brand: string | null;
    color: string | null;
    lostAt: string;
    privateDetails: string | null;
    status: string;
    zoneName: string;
  };
  found: {
    id: string;
    refCode: string;
    title: string;
    description: string;
    brand: string | null;
    color: string | null;
    foundAt: string;
    storageLocation: string | null;
    status: string;
    zoneName: string;
    quickLog: boolean;
  };
  privateNotes: string;
  photoUrl: string | null;
  handover: {
    handed_to_name: string;
    id_checked: number;
    handed_at: string;
    notes: string | null;
  } | null;
  history: { id: string; action: string; actorId: string | null; details: string; createdAt: string }[];
}

export interface Dashboard {
  itemsLogged: number;
  itemsReturned: number;
  returnRate: number;
  medianHours: number | null;
  inStorage: number;
  openLost: number;
  openCases: number;
  demoItems: number;
  includesDemo: boolean;
}

export interface AuditEntry {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  details: string;
  created_at: string;
  actor_name: string | null;
  actor_email: string | null;
}

export interface NotificationRow {
  id: string;
  type: string;
  body: string;
  matchId: string | null;
  read: number;
  createdAt: string;
}

// Building an Intl formatter is slow, and a list can format hundreds of rows.
// Keep one formatter per time zone.
const dateTimeFormats = new Map<string, Intl.DateTimeFormat>();
const dateFormats = new Map<string, Intl.DateTimeFormat>();

function formatter(cache: Map<string, Intl.DateTimeFormat>, tz: string, withTime: boolean) {
  let found = cache.get(tz);
  if (!found) {
    found = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    });
    cache.set(tz, found);
  }
  return found;
}

export function fmtDateTime(iso: string | null, tz: string) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return formatter(dateTimeFormats, tz, true).format(date);
}

export function fmtDate(iso: string | null, tz: string) {
  if (!iso) return '—';
  const date = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  if (Number.isNaN(date.getTime())) return iso;
  return formatter(dateFormats, tz, false).format(date);
}

export function localInput(date = new Date()) {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

/** Resize a photo in the browser before upload. Keeps the payload small. */
export function fileToPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      reject(new Error('Use a JPEG, PNG or WebP photo.'));
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      const max = 1000;
      const scale = Math.min(1, max / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(image.width * scale);
      canvas.height = Math.round(image.height * scale);
      const context = canvas.getContext('2d');
      if (!context) {
        reject(new Error('Could not read the photo.'));
        return;
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.82));
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read the photo.'));
    };
    image.src = url;
  });
}
