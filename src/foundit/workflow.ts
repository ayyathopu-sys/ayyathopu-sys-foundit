import type { FoundStatus, LostStatus, MatchStatus } from './types';

/**
 * The case state machine. Server-enforced and unit tested.
 * The app never decides ownership. Staff verify in person.
 */

export type CaseAction =
  | 'start_review'
  | 'dismiss'
  | 'verify'
  | 'reject'
  | 'ready_for_pickup'
  | 'return';

export interface TransitionInput {
  status: MatchStatus;
  foundStatus: FoundStatus;
  note?: string;
  pickupWindow?: string;
  handover?: boolean;
}

export interface TransitionOk {
  ok: true;
  match: MatchStatus;
  found: FoundStatus;
  lost: LostStatus;
  message: string;
}

export interface TransitionError {
  ok: false;
  error: string;
}

const LABELS: Record<MatchStatus, string> = {
  candidate: 'candidate',
  dismissed: 'dismissed',
  in_review: 'in review',
  verified: 'verified',
  rejected: 'rejected',
  ready_for_pickup: 'ready for pickup',
  returned: 'returned',
};

export function transition(input: TransitionInput, action: CaseAction): TransitionOk | TransitionError {
  const fail = (error: string): TransitionError => ({ ok: false, error });
  const note = (input.note ?? '').trim();
  const wrong = (expected: string) =>
    fail(`This case is ${LABELS[input.status]}. That action needs a case in ${expected}.`);

  if (action === 'start_review') {
    if (input.status !== 'candidate') return wrong('candidate');
    if (input.foundStatus !== 'in_storage') {
      return fail('The found item is already in review for another claim. Finish that case first.');
    }
    return {
      ok: true,
      match: 'in_review',
      found: 'claim_in_review',
      lost: 'in_review',
      message: 'Review started. The found item is now marked claim in review.',
    };
  }

  if (action === 'dismiss') {
    if (input.status !== 'candidate') return wrong('candidate');
    return {
      ok: true,
      match: 'dismissed',
      found: input.foundStatus,
      lost: 'open',
      message: 'Candidate dismissed.',
    };
  }

  if (action === 'verify') {
    if (input.status !== 'in_review') return wrong('in review');
    if (!note) return fail('Write a note about the in-person check before you verify.');
    return {
      ok: true,
      match: 'verified',
      found: input.foundStatus,
      lost: 'in_review',
      message: 'Ownership verified in person. Next step: ready for pickup.',
    };
  }

  if (action === 'reject') {
    if (input.status !== 'in_review') return wrong('in review');
    if (!note) return fail('Write a note that says why the claim was rejected.');
    return {
      ok: true,
      match: 'rejected',
      found: 'in_storage',
      lost: 'open',
      message: 'Claim rejected. The found item is back in storage and the report is open.',
    };
  }

  if (action === 'ready_for_pickup') {
    if (input.status !== 'verified') return wrong('verified');
    if (!input.pickupWindow || !input.pickupWindow.trim()) {
      return fail('Add a pickup window before you mark the case ready for pickup.');
    }
    return {
      ok: true,
      match: 'ready_for_pickup',
      found: 'ready_for_pickup',
      lost: 'ready_for_pickup',
      message: 'Case is ready for pickup. The owner can collect the item at the desk.',
    };
  }

  if (action === 'return') {
    if (input.status !== 'ready_for_pickup') return wrong('ready for pickup');
    if (!input.handover) return fail('Record the handover: name of the person and the ID check.');
    return {
      ok: true,
      match: 'returned',
      found: 'returned',
      lost: 'returned',
      message: 'Handover recorded. The case is closed.',
    };
  }

  return fail('Unknown action.');
}

export function allowedActions(status: MatchStatus): CaseAction[] {
  switch (status) {
    case 'candidate':
      return ['start_review', 'dismiss'];
    case 'in_review':
      return ['verify', 'reject'];
    case 'verified':
      return ['ready_for_pickup'];
    case 'ready_for_pickup':
      return ['return'];
    default:
      return [];
  }
}
