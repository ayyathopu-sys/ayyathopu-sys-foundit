import { bandOf, type Band } from './types';

/**
 * Rule-based shortlist scoring. Pure functions only: no database, no AI.
 * A score is a ranking aid for desk staff. It is not proof of ownership.
 */

export interface MatchItem {
  id: string;
  category: string;
  title: string;
  description: string;
  brand: string | null;
  color: string | null;
  zoneId: string;
  at: string;
}

export interface ZoneInfo {
  id: string;
  zoneGroup: string;
}

export type SignalName = 'Description' | 'Colour' | 'Brand' | 'Time' | 'Zone';

export interface Reason {
  signal: SignalName;
  weight: number;
  /** null means the signal was inactive (unknown on one side). */
  value: number | null;
  points: number;
  note: string;
}

export interface ScoreResult {
  score: number;
  rawScore: number;
  band: Band;
  reasons: Reason[];
  activeSignals: number;
  caps: string[];
}

export const WEIGHTS: Record<SignalName, number> = {
  Description: 30,
  Colour: 20,
  Brand: 20,
  Time: 15,
  Zone: 15,
};

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'but', 'by', 'can', 'could', 'did', 'do', 'does',
  'for', 'from', 'had', 'has', 'have', 'he', 'her', 'here', 'hers', 'him', 'his', 'how', 'i', 'if', 'in',
  'into', 'is', 'it', 'its', 'just', 'me', 'my', 'of', 'on', 'or', 'our', 'out', 'she', 'so', 'some',
  'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'those', 'to', 'too', 'up',
  'was', 'we', 'were', 'what', 'when', 'where', 'which', 'who', 'why', 'will', 'with', 'would', 'you',
  'your', 'lost', 'found', 'item', 'near', 'around', 'about', 'left', 'missing', 'please',
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ')
    .split(' ')
    .map((t) => t.trim())
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

export function jaccard(a: string[], b: string[]): number {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let shared = 0;
  for (const token of setA) if (setB.has(token)) shared += 1;
  return shared / (setA.size + setB.size - shared);
}

const COLOR_FAMILY: Record<string, string> = {
  black: 'dark',
  grey: 'dark',
  gray: 'dark',
  charcoal: 'dark',
  navy: 'blue',
  blue: 'blue',
  sky: 'blue',
  teal: 'blue',
  turquoise: 'blue',
  white: 'light',
  cream: 'light',
  ivory: 'light',
  silver: 'light',
  red: 'red',
  maroon: 'red',
  burgundy: 'red',
  pink: 'red',
  brown: 'brown',
  tan: 'brown',
  beige: 'brown',
  khaki: 'brown',
  green: 'green',
  olive: 'green',
  yellow: 'yellow',
  gold: 'yellow',
  orange: 'orange',
  purple: 'purple',
  violet: 'purple',
};

export function normalizeColor(value: string | null | undefined): string | null {
  if (!value) return null;
  const clean = value.toLowerCase().replace(/[^a-z]+/g, '');
  return clean.length ? clean : null;
}

function colorFamily(value: string): string {
  return COLOR_FAMILY[value] ?? value;
}

export function colorSignal(a: string | null, b: string | null): number | null {
  const left = normalizeColor(a);
  const right = normalizeColor(b);
  if (!left || !right) return null;
  if (left === right) return 1;
  if (colorFamily(left) === colorFamily(right)) return 0.5;
  return 0;
}

export function normalizeBrand(value: string | null | undefined): string | null {
  if (!value) return null;
  const clean = value.toLowerCase().replace(/[^a-z0-9]+/g, '');
  return clean.length ? clean : null;
}

/** Time signal: 1 from 3 h before the loss up to 24 h after, falling to 0 at 14 days. */
export function timeSignal(lostAt: string, foundAt: string): number | null {
  const lost = new Date(lostAt).getTime();
  const found = new Date(foundAt).getTime();
  if (Number.isNaN(lost) || Number.isNaN(found)) return null;
  const hours = (found - lost) / 3_600_000;
  if (hours < -3) return null; // hard filter handled by caller too
  if (hours <= 24) return 1;
  const full = 24;
  const end = 14 * 24;
  if (hours >= end) return 0;
  return 1 - (hours - full) / (end - full);
}

export function zoneSignal(lostZoneId: string, foundZoneId: string, zones: ZoneInfo[]): number {
  if (lostZoneId === foundZoneId) return 1;
  const lostZone = zones.find((z) => z.id === lostZoneId);
  const foundZone = zones.find((z) => z.id === foundZoneId);
  if (lostZone && foundZone && lostZone.zoneGroup === foundZone.zoneGroup) return 0.5;
  return 0;
}

function round1(n: number): string {
  return (Math.round(n * 10) / 10).toFixed(1);
}

/**
 * Hard filters return null: different category, or a found time
 * earlier than three hours before the loss.
 */
export function scorePair(lost: MatchItem, found: MatchItem, zones: ZoneInfo[]): ScoreResult | null {
  if (lost.category !== found.category) return null;

  const lostMs = new Date(lost.at).getTime();
  const foundMs = new Date(found.at).getTime();
  if (Number.isNaN(lostMs) || Number.isNaN(foundMs)) return null;
  if (foundMs < lostMs - 3 * 3_600_000) return null;

  const reasons: Reason[] = [];

  // Description (Jaccard over title + description tokens).
  const lostTokens = tokenize(`${lost.title} ${lost.description}`);
  const foundTokens = tokenize(`${found.title} ${found.description}`);
  const descriptionActive = lostTokens.length > 0 && foundTokens.length > 0;
  const descriptionValue = descriptionActive ? jaccard(lostTokens, foundTokens) : null;
  reasons.push({
    signal: 'Description',
    weight: WEIGHTS.Description,
    value: descriptionValue,
    points: descriptionValue === null ? 0 : WEIGHTS.Description * descriptionValue,
    note:
      descriptionValue === null
        ? 'No description on one side, signal inactive'
        : `Shared keywords: ${round1(descriptionValue)} of both descriptions`,
  });

  // Colour.
  const colorValue = colorSignal(lost.color, found.color);
  reasons.push({
    signal: 'Colour',
    weight: WEIGHTS.Colour,
    value: colorValue,
    points: colorValue === null ? 0 : WEIGHTS.Colour * colorValue,
    note:
      colorValue === null
        ? 'Colour unknown on one side, signal inactive'
        : colorValue === 1
          ? `Same colour: ${lost.color}`
          : colorValue === 0.5
            ? `Related colours: ${lost.color} and ${found.color}`
            : `Different colours: ${lost.color} and ${found.color}`,
  });

  // Brand.
  const leftBrand = normalizeBrand(lost.brand);
  const rightBrand = normalizeBrand(found.brand);
  const brandActive = leftBrand !== null && rightBrand !== null;
  const brandValue = brandActive ? (leftBrand === rightBrand ? 1 : 0) : null;
  reasons.push({
    signal: 'Brand',
    weight: WEIGHTS.Brand,
    value: brandValue,
    points: brandValue === null ? 0 : WEIGHTS.Brand * brandValue,
    note:
      brandValue === null
        ? 'Brand unknown on one side, signal inactive'
        : brandValue === 1
          ? `Same brand: ${lost.brand}`
          : `Different brands: ${lost.brand} and ${found.brand}`,
  });

  // Time.
  const timeValue = timeSignal(lost.at, found.at);
  const hours = (foundMs - lostMs) / 3_600_000;
  reasons.push({
    signal: 'Time',
    weight: WEIGHTS.Time,
    value: timeValue,
    points: timeValue === null ? 0 : WEIGHTS.Time * timeValue,
    note:
      timeValue === null
        ? 'Time unknown'
        : hours < 0
          ? `Found ${round1(Math.abs(hours))} h before the loss`
          : `Found ${round1(hours)} h after the loss`,
  });

  // Zone.
  const zoneValue = zoneSignal(lost.zoneId, found.zoneId, zones);
  const lostZoneName = zones.find((z) => z.id === lost.zoneId)?.zoneGroup;
  const foundZoneName = zones.find((z) => z.id === found.zoneId)?.zoneGroup;
  reasons.push({
    signal: 'Zone',
    weight: WEIGHTS.Zone,
    value: zoneValue,
    points: WEIGHTS.Zone * zoneValue,
    note:
      zoneValue === 1
        ? 'Same zone'
        : zoneValue === 0.5
          ? `Nearby zones in the same group (${lostZoneName})`
          : `Different zones (${lostZoneName ?? 'unknown'} and ${foundZoneName ?? 'unknown'})`,
  });

  const active = reasons.filter((r) => r.value !== null);
  const weightSum = active.reduce((sum, r) => sum + r.weight, 0);
  if (weightSum === 0) return null;
  const weighted = active.reduce((sum, r) => sum + r.weight * (r.value ?? 0), 0);
  const rawScore = Math.round((weighted / weightSum) * 100);

  let score = rawScore;
  const caps: string[] = [];
  if (active.length < 4) {
    score = Math.min(score, 74);
    caps.push('Fewer than 4 active signals: capped at 74');
  }
  if (brandActive && brandValue === 0) {
    score = Math.min(score, 49);
    caps.push('Both brands known and different: capped at 49');
  }

  return {
    score,
    rawScore,
    band: bandOf(score),
    reasons,
    activeSignals: active.length,
    caps,
  };
}
