export const CATEGORIES = [
  'electronics',
  'id_card',
  'wallet',
  'bag',
  'book',
  'clothing',
  'keys',
  'accessories',
  'document',
  'other',
] as const;

export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABEL: Record<Category, string> = {
  electronics: 'Electronics',
  id_card: 'ID card',
  wallet: 'Wallet',
  bag: 'Bag',
  book: 'Book',
  clothing: 'Clothing',
  keys: 'Keys',
  accessories: 'Accessories',
  document: 'Document',
  other: 'Other',
};

export const SENSITIVE_CATEGORIES: Category[] = ['id_card', 'wallet', 'document'];

export function isCategory(value: string): value is Category {
  return (CATEGORIES as readonly string[]).includes(value);
}

export function isSensitive(category: string): boolean {
  return (SENSITIVE_CATEGORIES as string[]).includes(category);
}

export const LOST_STATUSES = ['open', 'in_review', 'ready_for_pickup', 'returned', 'closed'] as const;
export type LostStatus = (typeof LOST_STATUSES)[number];

export const FOUND_STATUSES = ['in_storage', 'claim_in_review', 'ready_for_pickup', 'returned', 'disposed'] as const;
export type FoundStatus = (typeof FOUND_STATUSES)[number];

export const MATCH_STATUSES = [
  'candidate',
  'dismissed',
  'in_review',
  'verified',
  'rejected',
  'ready_for_pickup',
  'returned',
] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

export const ACTIVE_MATCH_STATUSES: MatchStatus[] = ['in_review', 'verified', 'ready_for_pickup'];

export type Band = 'strong' | 'possible' | 'weak' | 'none';

export function bandOf(score: number): Band {
  if (score >= 75) return 'strong';
  if (score >= 50) return 'possible';
  if (score >= 30) return 'weak';
  return 'none';
}

export function categoryLabel(category: string): string {
  return isCategory(category) ? CATEGORY_LABEL[category] : category;
}

export const STATUS_LABEL: Record<string, string> = {
  open: 'Open',
  in_review: 'In review',
  ready_for_pickup: 'Ready for pickup',
  returned: 'Returned',
  closed: 'Closed',
  in_storage: 'In storage',
  claim_in_review: 'Claim in review',
  disposed: 'Disposed',
  candidate: 'Candidate',
  dismissed: 'Dismissed',
  verified: 'Verified',
  rejected: 'Rejected',
};
