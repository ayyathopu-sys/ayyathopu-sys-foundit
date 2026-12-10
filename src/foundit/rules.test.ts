import { describe, expect, it } from 'vitest';
import { colorSignal, scorePair, timeSignal, zoneSignal, type MatchItem, type ZoneInfo } from './matching';
import { allowedActions, transition } from './workflow';
import { bandOf } from './types';

const zones: ZoneInfo[] = [
  { id: 'z-library', zoneGroup: 'central' },
  { id: 'z-cafeteria', zoneGroup: 'central' },
  { id: 'z-block-a', zoneGroup: 'north' },
];

function item(over: Partial<MatchItem> = {}): MatchItem {
  return {
    id: 'x',
    category: 'electronics',
    title: 'Black Lenovo ThinkPad laptop',
    description: 'Black laptop in a sleeve',
    brand: 'Lenovo',
    color: 'Black',
    zoneId: 'z-library',
    at: '2026-12-10T10:00:00.000Z',
    ...over,
  };
}

describe('score bands', () => {
  it('uses the four documented bands and their edges', () => {
    expect(bandOf(0)).toBe('none');
    expect(bandOf(29)).toBe('none');
    expect(bandOf(30)).toBe('weak');
    expect(bandOf(49)).toBe('weak');
    expect(bandOf(50)).toBe('possible');
    expect(bandOf(74)).toBe('possible');
    expect(bandOf(75)).toBe('strong');
    expect(bandOf(100)).toBe('strong');
  });
});

describe('colour and zone signals', () => {
  it('scores the same colour full and a related colour half', () => {
    expect(colorSignal('Black', 'black')).toBe(1);
    expect(colorSignal('Navy', 'Blue')).toBe(0.5);
    expect(colorSignal('Black', 'White')).toBe(0);
    expect(colorSignal(null, 'Black')).toBeNull();
  });

  it('scores the same zone, a nearby zone and a far zone', () => {
    expect(zoneSignal('z-library', 'z-library', zones)).toBe(1);
    expect(zoneSignal('z-library', 'z-cafeteria', zones)).toBe(0.5);
    expect(zoneSignal('z-library', 'z-block-a', zones)).toBe(0);
  });
});

describe('time signal', () => {
  it('drops from full to zero across 14 days', () => {
    expect(timeSignal('2026-12-10T10:00:00.000Z', '2026-12-10T12:00:00.000Z')).toBe(1);
    expect(timeSignal('2026-12-10T10:00:00.000Z', '2026-12-25T10:00:00.000Z')).toBe(0);
    const middle = timeSignal('2026-12-10T10:00:00.000Z', '2026-12-17T10:00:00.000Z');
    expect(middle).toBeGreaterThan(0);
    expect(middle).toBeLessThan(1);
  });

  it('returns null for a found time far before the loss', () => {
    expect(timeSignal('2026-12-10T10:00:00.000Z', '2026-12-10T01:00:00.000Z')).toBeNull();
  });
});

describe('scorePair', () => {
  it('never pairs two different categories', () => {
    expect(scorePair(item(), item({ category: 'wallet' }), zones)).toBeNull();
  });

  it('never pairs an item found long before the loss', () => {
    expect(scorePair(item({ at: '2026-12-10T10:00:00.000Z' }), item({ at: '2026-12-10T01:00:00.000Z' }), zones)).toBeNull();
  });

  it('gives the same item in the same place the top score', () => {
    const result = scorePair(item(), item({ at: '2026-12-10T11:00:00.000Z' }), zones);
    expect(result?.score).toBe(100);
    expect(result?.activeSignals).toBe(5);
    expect(result?.reasons).toHaveLength(5);
  });

  it('caps two known and different brands at 49', () => {
    const result = scorePair(item(), item({ brand: 'Dell', at: '2026-12-10T11:00:00.000Z' }), zones);
    expect(result?.score).toBeLessThanOrEqual(49);
    expect(result?.caps.join(' ')).toContain('different');
    expect(result?.band).toBe('weak');
  });

  it('caps a pair with fewer than four active signals at 74', () => {
    // No colour, no brand and no text on the found side: only time and zone are active.
    const result = scorePair(
      item(),
      item({ title: '', description: '', brand: null, color: null, at: '2026-12-10T11:00:00.000Z' }),
      zones,
    );
    expect(result?.activeSignals).toBeLessThan(4);
    expect(result?.score).toBeLessThanOrEqual(74);
  });

  it('keeps every reason readable and inside its weight', () => {
    const result = scorePair(item(), item({ at: '2026-12-10T11:00:00.000Z' }), zones);
    for (const reason of result?.reasons ?? []) {
      expect(reason.note.length).toBeGreaterThan(0);
      expect(reason.points).toBeGreaterThanOrEqual(0);
      expect(reason.points).toBeLessThanOrEqual(reason.weight);
    }
  });
});

describe('workflow table', () => {
  it('lists every action for every status', () => {
    expect(allowedActions('candidate')).toEqual(['start_review', 'dismiss']);
    expect(allowedActions('in_review')).toEqual(['verify', 'reject']);
    expect(allowedActions('verified')).toEqual(['ready_for_pickup']);
    expect(allowedActions('ready_for_pickup')).toEqual(['return']);
    expect(allowedActions('returned')).toEqual([]);
    expect(allowedActions('dismissed')).toEqual([]);
    expect(allowedActions('rejected')).toEqual([]);
  });

  it('refuses to dismiss a case that is already in review', () => {
    const result = transition({ status: 'in_review', foundStatus: 'claim_in_review' }, 'dismiss');
    expect(result.ok).toBe(false);
  });

  it('trims a note and refuses a note that is only spaces', () => {
    expect(transition({ status: 'in_review', foundStatus: 'claim_in_review', note: '   ' }, 'verify').ok).toBe(false);
    expect(
      transition({ status: 'in_review', foundStatus: 'claim_in_review', note: '  Serial matches  ' }, 'verify'),
    ).toMatchObject({ ok: true, match: 'verified' });
  });

  it('refuses an unknown action', () => {
    const result = transition({ status: 'candidate', foundStatus: 'in_storage' }, 'explode' as never);
    expect(result.ok).toBe(false);
  });

  it('keeps the item in storage when a candidate is dismissed', () => {
    expect(transition({ status: 'candidate', foundStatus: 'in_storage' }, 'dismiss')).toMatchObject({
      ok: true,
      found: 'in_storage',
      lost: 'open',
    });
  });
});
