import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaffApp } from './staff';
import { OwnerApp } from './owner';
import type { Me } from './api';

const me: Me = {
  user: { name: 'Asha Rao', email: 'asha@campus.test', picture: null },
  role: 'staff',
  zones: [
    { id: 'z-library', name: 'Library', zoneGroup: 'central' },
    { id: 'z-cafeteria', name: 'Cafeteria', zoneGroup: 'central' },
  ],
  venueTimezone: 'Asia/Kolkata',
  deskName: 'Library desk',
  visionEnabled: false,
  staffAllowList: false,
};

function staffMarkup(parts: string[]) {
  return renderToStaticMarkup(<StaffApp me={me} parts={parts} />);
}

function ownerMarkup(parts: string[]) {
  return renderToStaticMarkup(<OwnerApp me={{ ...me, role: 'owner' }} parts={parts} />);
}

describe('desk screens render without a browser', () => {
  it('renders the candidate queue with its honesty line', () => {
    const html = staffMarkup(['queue']);
    expect(html).toContain('Candidate queue');
    expect(html).toContain('A score is a shortlist, not proof of ownership.');
  });

  it('renders the full intake form and the off note', () => {
    const html = staffMarkup(['intake']);
    expect(html).toContain('Log a found item');
    expect(html).toContain('Save found item');
    expect(html).toContain('Private notes');
  });

  it('renders found items, numbers, demo and audit screens', () => {
    expect(staffMarkup(['found'])).toContain('Found items');
    expect(staffMarkup(['dashboard'])).toContain('Desk numbers');
    expect(staffMarkup(['demo'])).toContain('Demo');
    expect(staffMarkup(['audit'])).toContain('Audit log');
  });

  it('renders a case page shell for a case id', () => {
    const html = staffMarkup(['case', 'case-123']);
    expect(html).toContain('role="status"');
  });

  it('falls back to the queue for an unknown desk route', () => {
    expect(staffMarkup(['nope'])).toContain('Candidate queue');
  });
});

describe('owner screens render without a browser', () => {
  it('renders my reports and the new report form', () => {
    expect(ownerMarkup(['reports'])).toContain('My lost reports');
    const form = ownerMarkup(['reports', 'new']);
    expect(form).toContain('Private details');
    expect(form).toContain('Save report');
  });

  it('renders the public found list and messages', () => {
    expect(ownerMarkup(['found'])).toContain('Check found items');
    expect(ownerMarkup(['notifications'])).toContain('Messages');
  });

  it('renders the privacy page', () => {
    expect(ownerMarkup(['privacy'])).toContain('Privacy');
  });

  it('shows a not-found card for an unknown owner route', () => {
    expect(ownerMarkup(['nope'])).toContain('Page not found');
  });
});
