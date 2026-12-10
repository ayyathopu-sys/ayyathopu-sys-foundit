import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Badge, Card, Disclaimer, DISCLAIMER, Field, ScoreBadge, StatusBadge, TextInput } from './ui';
import { Icon, type IconName } from './icons';
import { STATUS_LABEL } from './types';

const ICON_NAMES: IconName[] = [
  'clipboard',
  'search',
  'mail',
  'target',
  'archive',
  'plus',
  'chart',
  'flask',
  'receipt',
  'check',
  'shield',
];

describe('interface primitives', () => {
  it('renders a card title as a second level heading', () => {
    const html = renderToStaticMarkup(
      <Card title="Shortlist" sub="Ranked pairs">
        <p>Body</p>
      </Card>,
    );
    expect(html).toContain('<h2 class="card-title">Shortlist</h2>');
    expect(html).toContain('Ranked pairs');
  });

  it('keeps the score disclaimer exact and visible', () => {
    expect(DISCLAIMER).toBe('A score is a shortlist, not proof of ownership.');
    expect(renderToStaticMarkup(<Disclaimer />)).toContain(DISCLAIMER);
  });

  it('shows a human status label, never a raw code', () => {
    for (const [status, label] of Object.entries(STATUS_LABEL)) {
      const html = renderToStaticMarkup(<StatusBadge status={status} />);
      expect(html).toContain(label);
      expect(html).not.toContain(`>${status}<`);
    }
  });

  it('gives a score a readable label for screen readers', () => {
    const html = renderToStaticMarkup(<ScoreBadge score={72} band="strong" />);
    expect(html).toContain('aria-label="Score 72 out of 100"');
    expect(html).toContain('>72<');
  });

  it('says a badge tone in its class name', () => {
    expect(renderToStaticMarkup(<Badge tone="teal">Ready</Badge>)).toContain('badge-teal');
  });

  it('ties a field error to its input', () => {
    const html = renderToStaticMarkup(
      <Field label="Title" hint="Short name" error="Give the item a title.">
        <TextInput invalid />
      </Field>,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('aria-invalid="true"');
    const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1] ?? '';
    expect(describedBy).not.toBe('');
    for (const id of describedBy.split(' ')) {
      expect(html).toContain(`id="${id}"`);
    }
  });

  it('ties the hint to its input when there is no error', () => {
    const html = renderToStaticMarkup(
      <Field label="Photo" hint="JPEG, PNG or WebP.">
        <TextInput type="file" />
      </Field>,
    );
    const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1] ?? '';
    expect(describedBy).not.toBe('');
    expect(html).toContain(`id="${describedBy}"`);
    expect(html).toContain('JPEG, PNG or WebP.');
  });
});

describe('icons', () => {
  it('renders every icon as a crisp hidden vector', () => {
    for (const name of ICON_NAMES) {
      const html = renderToStaticMarkup(<Icon name={name} />);
      expect(html).toContain('<svg');
      expect(html).toContain('viewBox="0 0 24 24"');
      expect(html).toContain('stroke="currentColor"');
      expect(html).toContain('aria-hidden="true"');
      expect(html).not.toContain('<img');
    }
  });

  it('draws with vector geometry, not an emoji font', () => {
    const html = renderToStaticMarkup(<Icon name="target" size={22} />);
    expect(html).toContain('width="22"');
    expect(html).toContain('<circle');
    expect(html).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
  });
});
