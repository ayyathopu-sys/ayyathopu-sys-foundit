import { describe, expect, it } from 'vitest';
import { allowedActions, transition } from './workflow';

describe('case workflow', () => {
  it('starts review only from a candidate with the item in storage', () => {
    const ok = transition({ status: 'candidate', foundStatus: 'in_storage' }, 'start_review');
    expect(ok).toMatchObject({ ok: true, match: 'in_review', found: 'claim_in_review', lost: 'in_review' });

    const blocked = transition({ status: 'candidate', foundStatus: 'claim_in_review' }, 'start_review');
    expect(blocked.ok).toBe(false);
  });

  it('dismisses a candidate', () => {
    expect(transition({ status: 'candidate', foundStatus: 'in_storage' }, 'dismiss')).toMatchObject({
      ok: true,
      match: 'dismissed',
    });
  });

  it('requires a note to verify ownership', () => {
    expect(transition({ status: 'in_review', foundStatus: 'claim_in_review' }, 'verify').ok).toBe(false);
    expect(
      transition({ status: 'in_review', foundStatus: 'claim_in_review', note: 'Serial number matches on the sticker.' }, 'verify'),
    ).toMatchObject({ ok: true, match: 'verified' });
  });

  it('puts the item back in storage when a claim is rejected', () => {
    expect(
      transition({ status: 'in_review', foundStatus: 'claim_in_review', note: 'Wrong wallpaper.' }, 'reject'),
    ).toMatchObject({ ok: true, match: 'rejected', found: 'in_storage', lost: 'open' });
  });

  it('requires a pickup window before ready for pickup', () => {
    expect(transition({ status: 'verified', foundStatus: 'claim_in_review' }, 'ready_for_pickup').ok).toBe(false);
    expect(
      transition(
        { status: 'verified', foundStatus: 'claim_in_review', pickupWindow: 'Mon to Fri, 10:00 to 17:00' },
        'ready_for_pickup',
      ),
    ).toMatchObject({ ok: true, match: 'ready_for_pickup', found: 'ready_for_pickup', lost: 'ready_for_pickup' });
  });

  it('requires a handover to close the case', () => {
    expect(transition({ status: 'ready_for_pickup', foundStatus: 'ready_for_pickup' }, 'return').ok).toBe(false);
    expect(
      transition({ status: 'ready_for_pickup', foundStatus: 'ready_for_pickup', handover: true }, 'return'),
    ).toMatchObject({ ok: true, match: 'returned', found: 'returned', lost: 'returned' });
  });

  it('rejects illegal moves with a clear error', () => {
    const result = transition({ status: 'candidate', foundStatus: 'in_storage' }, 'verify');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('candidate');
  });

  it('lists the actions for each status', () => {
    expect(allowedActions('candidate')).toEqual(['start_review', 'dismiss']);
    expect(allowedActions('ready_for_pickup')).toEqual(['return']);
    expect(allowedActions('returned')).toEqual([]);
  });
});
