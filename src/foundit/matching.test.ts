import { describe, expect, it } from 'vitest';
import { bandOf } from './types';
import { colorSignal, jaccard, scorePair, timeSignal, tokenize, type MatchItem, type ZoneInfo } from './matching';

const zones: ZoneInfo[] = [
  { id: 'z-library', zoneGroup: 'central' },
  { id: 'z-cafeteria', zoneGroup: 'central' },
  { id: 'z-block-a', zoneGroup: 'north' },
  { id: 'z-block-b', zoneGroup: 'north' },
];

const HOUR = 3_600_000;
const base = new Date('2026-12-10T09:00:00.000Z').getTime();

function item(overrides: Partial<MatchItem> = {}): MatchItem {
  return {
    id: 'x',
    category: 'electronics',
    title: 'Lenovo ThinkPad laptop',
    description: 'Black Lenovo ThinkPad laptop in a black sleeve with charger',
    brand: 'Lenovo',
    color: 'Black',
    zoneId: 'z-library',
    at: new Date(base).toISOString(),
    ...overrides,
  };
}

describe('matching engine', () => {
  it('scores a perfect pair as strong', () => {
    const result = scorePair(item({ id: 'lost' }), item({ id: 'found', at: new Date(base + HOUR).toISOString() }), zones);
    expect(result).not.toBeNull();
    expect(result!.score).toBeGreaterThanOrEqual(75);
    expect(result!.band).toBe('strong');
    expect(result!.activeSignals).toBe(5);
  });

  it('does not score a strong match when both brands are known and different', () => {
    const result = scorePair(item({ id: 'lost' }), item({ id: 'found', brand: 'Dell', at: new Date(base + HOUR).toISOString() }), zones);
    expect(result).not.toBeNull();
    expect(result!.score).toBeLessThan(50);
    expect(result!.band).not.toBe('strong');
    expect(result!.caps.join(' ')).toContain('capped at 49');
  });

  it('excludes a found item logged before the loss', () => {
    const result = scorePair(item({ id: 'lost' }), item({ id: 'found', at: new Date(base - 5 * HOUR).toISOString() }), zones);
    expect(result).toBeNull();
  });

  it('excludes a different category', () => {
    const result = scorePair(item({ id: 'lost' }), item({ id: 'found', category: 'bag' }), zones);
    expect(result).toBeNull();
  });

  it('works when brand is missing and records the signal as inactive', () => {
    const result = scorePair(item({ id: 'lost' }), item({ id: 'found', brand: null, at: new Date(base + 2 * HOUR).toISOString() }), zones);
    expect(result).not.toBeNull();
    expect(result!.activeSignals).toBe(4);
    expect(result!.reasons.find((r) => r.signal === 'Brand')?.value).toBeNull();
  });

  it('caps at 74 when fewer than four signals are active', () => {
    const result = scorePair(
      item({ id: 'lost', description: '', brand: null, color: null }),
      item({ id: 'found', description: '', brand: null, color: null, at: new Date(base + HOUR).toISOString() }),
      zones,
    );
    expect(result).not.toBeNull();
    expect(result!.activeSignals).toBe(3);
    expect(result!.score).toBeLessThanOrEqual(74);
  });

  it('describes two black laptops in different zones with different brands as not strong', () => {
    const result = scorePair(
      item({ id: 'lost', brand: 'HP', zoneId: 'z-cafeteria' }),
      item({ id: 'found', brand: 'Lenovo', zoneId: 'z-block-b', at: new Date(base + 5 * HOUR).toISOString() }),
      zones,
    );
    expect(result).not.toBeNull();
    expect(result!.score).toBeLessThan(50);
  });

  it('uses the same zone group as a partial zone match', () => {
    const result = scorePair(item({ id: 'lost', zoneId: 'z-library' }), item({ id: 'found', zoneId: 'z-cafeteria' }), zones);
    expect(result!.reasons.find((r) => r.signal === 'Zone')?.value).toBe(0.5);
  });

  it('keeps the time signal at 1 within a day and falls to 0 at 14 days', () => {
    expect(timeSignal(new Date(base).toISOString(), new Date(base + 24 * HOUR).toISOString())).toBe(1);
    expect(timeSignal(new Date(base).toISOString(), new Date(base - 3 * HOUR).toISOString())).toBe(1);
    expect(timeSignal(new Date(base).toISOString(), new Date(base + 14 * 24 * HOUR).toISOString())).toBe(0);
    expect(timeSignal(new Date(base).toISOString(), new Date(base - 4 * HOUR).toISOString())).toBeNull();
  });

  it('treats related colours as 0.5 and unknown colours as inactive', () => {
    expect(colorSignal('black', 'grey')).toBe(0.5);
    expect(colorSignal('navy', 'blue')).toBe(0.5);
    expect(colorSignal('Black', 'black')).toBe(1);
    expect(colorSignal('red', 'blue')).toBe(0);
    expect(colorSignal(null, 'blue')).toBeNull();
  });

  it('compares descriptions with Jaccard over shared keywords', () => {
    expect(jaccard(tokenize('black lenovo laptop'), tokenize('black lenovo laptop sleeve'))).toBeCloseTo(3 / 4, 5);
    expect(jaccard([], ['a'])).toBe(0);
  });

  it('maps scores to bands', () => {
    expect(bandOf(75)).toBe('strong');
    expect(bandOf(74)).toBe('possible');
    expect(bandOf(50)).toBe('possible');
    expect(bandOf(49)).toBe('weak');
    expect(bandOf(30)).toBe('weak');
    expect(bandOf(29)).toBe('none');
  });
});
