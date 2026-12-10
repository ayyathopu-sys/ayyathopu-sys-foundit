// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import axe from 'axe-core';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  Badge,
  Btn,
  Card,
  Disclaimer,
  Empty,
  Field,
  ScoreBadge,
  Select,
  Spinner,
  Stat,
  StatusBadge,
  TextInput,
  ToastProvider,
} from './ui';
import { Icon } from './icons';

function Page() {
  return (
    <ToastProvider>
      <main id="main" tabIndex={-1} aria-label="Desk numbers">
        <h1>Desk numbers</h1>
        <p className="page-sub">Every number is one SQL query over stored rows.</p>
        <nav aria-label="Main">
          <a href="#/staff/queue" aria-current="page">
            <Icon name="target" />
            Candidates
          </a>
          <a href="#/staff/found">
            <Icon name="archive" />
            Found items
          </a>
        </nav>
        <Card title="Case" action={<Btn>Start review</Btn>}>
          <p>
            Lenovo ThinkPad <Badge tone="neutral">Quick log</Badge> <StatusBadge status="in_review" />{' '}
            <ScoreBadge score={100} band="strong" />
          </p>
          <Disclaimer />
          <Stat label="Items logged" value={6} note="Found items in the database" />
          <Field label="Short title" hint="Example: Black Lenovo ThinkPad laptop">
            <TextInput defaultValue="" />
          </Field>
          <Field label="Category" error="Pick a category">
            <Select defaultValue="electronics">
              <option value="electronics">Electronics</option>
            </Select>
          </Field>
          <Empty title="No items yet" sub="Log an item to see numbers move." />
          <Spinner label="Counting rows" />
        </Card>
      </main>
    </ToastProvider>
  );
}

describe('accessibility audit', () => {
  it('has no axe violation on a full page of components', async () => {
    document.body.innerHTML = renderToStaticMarkup(<Page />);
    const results = await axe.run(document.body, {
      // jsdom has no layout, so the colour-contrast rule cannot measure. It runs
      // in the browser pass instead.
      rules: { 'color-contrast': { enabled: false } },
    });
    const found = results.violations.map((violation) => `${violation.id}: ${violation.help}`);
    expect(found).toEqual([]);
  });
});
