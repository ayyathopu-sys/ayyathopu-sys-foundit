import { useCallback, useEffect, useState } from 'react';
import { navigate } from '../router';
import {
  api,
  ApiError,
  fmtDate,
  fmtDateTime,
  localInput,
  type LostReport,
  type Me,
  type NotificationRow,
} from './api';
import {
  Badge,
  Btn,
  Card,
  Empty,
  Field,
  Select,
  Spinner,
  StatusBadge,
  TextArea,
  TextInput,
  useToast,
} from './ui';
import { CATEGORIES, CATEGORY_LABEL, categoryLabel, isSensitive } from './types';

interface OwnerProps {
  me: Me;
  parts: string[];
}

export function OwnerApp({ me, parts }: OwnerProps) {
  const [page, id] = parts;

  if (page === 'privacy') return <PrivacyPage />;
  if (page === 'notifications') return <NotificationsPage tz={me.venueTimezone} />;
  if (page === 'found') return <FoundBrowsePage me={me} />;
  if (page === 'reports' && id === 'new') return <ReportForm me={me} />;
  if (page === 'reports' && id) return <ReportForm me={me} reportId={id} />;
  if (!page || page === 'reports') return <ReportsPage me={me} />;

  return (
    <Card title="Page not found">
      <p className="muted">That page does not exist.</p>
      <Btn onClick={() => navigate('/')}>Back to my reports</Btn>
    </Card>
  );
}

function ReportsPage({ me }: { me: Me }) {
  const [reports, setReports] = useState<LostReport[] | null>(null);
  const [error, setError] = useState('');
  const toast = useToast();

  const load = useCallback(() => {
    api<{ reports: LostReport[] }>('/api/lost-reports')
      .then((data) => setReports(data.reports))
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(load, [load]);

  const closeReport = async (report: LostReport) => {
    if (!window.confirm(`Close ${report.ref_code}? The desk will stop matching it.`)) return;
    try {
      await api(`/api/lost-reports/${report.id}`, { method: 'PATCH', body: JSON.stringify({ close: true }) });
      toast.push(`${report.ref_code} is closed.`);
      load();
    } catch (err) {
      toast.push((err as Error).message, 'error');
    }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>My lost reports</h1>
          <p className="page-sub">
            File one report. The desk checks it against every item in storage. You get a message here when the desk
            starts a review.
          </p>
        </div>
        <div className="row">
          <Btn variant="secondary" onClick={() => navigate('/found')}>
            Check found items
          </Btn>
          <Btn onClick={() => navigate('/reports/new')}>Report a lost item</Btn>
        </div>
      </div>

      {error && <div className="notice notice-warn">{error}</div>}
      {!reports && !error && <Spinner label="Loading your reports" />}

      {reports && reports.length === 0 && (
        <Empty
          title="No reports yet"
          sub="File a report with the details only you know. The desk uses them to check a claim in person."
          action={<Btn onClick={() => navigate('/reports/new')}>Report a lost item</Btn>}
        />
      )}

      {reports && reports.length > 0 && (
        <div className="list">
          {reports.map((report) => (
            <article className="list-row" key={report.id}>
              <div>
                <div className="list-title">
                  {report.title}
                  {report.ref_code && <span className="mono muted"> · {report.ref_code}</span>}
                </div>
                <div className="list-meta">
                  <Badge tone="neutral">{categoryLabel(report.category)}</Badge>
                  <StatusBadge status={report.status} />
                  <span>Lost {fmtDateTime(report.lost_at, me.venueTimezone)}</span>
                  <span>Filed {fmtDate(report.created_at, me.venueTimezone)}</span>
                </div>
              </div>
              <div className="row">
                {['open', 'in_review'].includes(report.status) && (
                  <Btn size="sm" variant="secondary" onClick={() => navigate(`/reports/${report.id}`)}>
                    Edit
                  </Btn>
                )}
                {report.status !== 'closed' && report.status !== 'returned' && (
                  <Btn size="sm" variant="ghost" onClick={() => void closeReport(report)}>
                    Close
                  </Btn>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

interface FormState {
  category: string;
  title: string;
  description: string;
  brand: string;
  color: string;
  zoneId: string;
  lostAt: string;
  privateDetails: string;
  consent: boolean;
}

const emptyForm = (me: Me): FormState => ({
  category: 'electronics',
  title: '',
  description: '',
  brand: '',
  color: '',
  zoneId: me.zones[0]?.id ?? '',
  lostAt: localInput(),
  privateDetails: '',
  consent: false,
});

function ReportForm({ me, reportId }: { me: Me; reportId?: string }) {
  const [form, setForm] = useState<FormState>(() => emptyForm(me));
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(Boolean(reportId));
  const toast = useToast();

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  useEffect(() => {
    if (!reportId) return;
    api<{ report: LostReport }>(`/api/lost-reports/${reportId}`)
      .then(({ report }) => {
        setForm({
          category: report.category,
          title: report.title,
          description: report.description ?? '',
          brand: report.brand ?? '',
          color: report.color ?? '',
          zoneId: report.zone_id,
          lostAt: localInput(new Date(report.lost_at)),
          privateDetails: report.private_details ?? '',
          consent: true,
        });
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, [reportId]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setFields({});
    const payload = {
      category: form.category,
      title: form.title,
      description: form.description,
      brand: form.brand,
      color: form.color,
      zoneId: form.zoneId,
      lostAt: new Date(form.lostAt).toISOString(),
      privateDetails: form.privateDetails,
      consent: reportId ? true : form.consent,
    };
    try {
      if (reportId) {
        await api(`/api/lost-reports/${reportId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        toast.push('Report updated. Matching ran again.');
      } else {
        const created = await api<{ report: LostReport }>('/api/lost-reports', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        toast.push(`${created.report.ref_code} saved. The desk can see it now.`);
      }
      navigate('/');
    } catch (err) {
      const apiError = err as ApiError;
      setFields(apiError.fields ?? {});
      setError(apiError.message);
      toast.push(apiError.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <Spinner label="Loading the report" />;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>{reportId ? 'Edit report' : 'Report a lost item'}</h1>
          <p className="page-sub">
            Put the facts everyone can see in the description. Put the details only you know in private details.
          </p>
        </div>
        <Btn variant="secondary" onClick={() => navigate('/')}>
          Cancel
        </Btn>
      </div>

      {error && <div className="notice notice-warn">{error}</div>}

      <form onSubmit={submit}>
        <Card>
          <div className="form-grid">
            <Field label="Category" error={fields.category}>
              <Select value={form.category} onChange={(e) => set('category', e.target.value)} invalid={Boolean(fields.category)}>
                {CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {CATEGORY_LABEL[category]}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Short title" error={fields.title} hint="Example: Black Lenovo laptop">
              <TextInput
                value={form.title}
                onChange={(e) => set('title', e.target.value)}
                placeholder="Black Lenovo laptop"
                invalid={Boolean(fields.title)}
                maxLength={120}
              />
            </Field>

            <Field label="Zone where you lost it" error={fields.zoneId}>
              <Select value={form.zoneId} onChange={(e) => set('zoneId', e.target.value)} invalid={Boolean(fields.zoneId)}>
                {me.zones.map((zone) => (
                  <option key={zone.id} value={zone.id}>
                    {zone.name}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Approximate date and time" error={fields.lostAt}>
              <TextInput
                type="datetime-local"
                value={form.lostAt}
                onChange={(e) => set('lostAt', e.target.value)}
                invalid={Boolean(fields.lostAt)}
              />
            </Field>

            <Field label="Brand" hint="Leave blank if you do not know.">
              <TextInput value={form.brand} onChange={(e) => set('brand', e.target.value)} maxLength={60} />
            </Field>

            <Field label="Colour" hint="Leave blank if you do not know.">
              <TextInput value={form.color} onChange={(e) => set('color', e.target.value)} maxLength={40} />
            </Field>

            <Field label="Description" className="span-2" hint="What it looks like from the outside. No serial numbers here.">
              <TextArea
                value={form.description}
                onChange={(e) => set('description', e.target.value)}
                placeholder="Black ThinkPad in a black sleeve. Small red panda sticker on the lid."
                maxLength={1000}
              />
            </Field>

            <Field
              label="Private details"
              className="span-2"
              hint="Only you and desk staff can see this. Use it for serial number, wallpaper, contents."
            >
              <TextArea
                value={form.privateDetails}
                onChange={(e) => set('privateDetails', e.target.value)}
                placeholder="Serial number ends 4471. Blue wallpaper with a mountain photo."
                maxLength={1000}
              />
            </Field>

            {!reportId && (
              <div className="span-2">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={form.consent}
                    onChange={(e) => set('consent', e.target.checked)}
                  />
                  <span>
                    I agree that the desk stores this report for 90 days. Read the{' '}
                    <a href="#/privacy" target="_blank" rel="noreferrer">
                      privacy note
                    </a>
                    . {fields.consent && <span className="field-error">{fields.consent}</span>}
                  </span>
                </label>
              </div>
            )}
          </div>
        </Card>

        <div className="row" style={{ marginTop: 16 }}>
          <Btn type="submit" size="lg" disabled={busy}>
            {busy ? 'Saving…' : reportId ? 'Save changes' : 'Save report'}
          </Btn>
          <Btn type="button" variant="secondary" onClick={() => navigate('/')}>
            Cancel
          </Btn>
        </div>
      </form>
    </div>
  );
}

function FoundBrowsePage({ me }: { me: Me }) {
  const [category, setCategory] = useState('');
  const [zone, setZone] = useState('');
  type FoundRow = { refCode: string; category: string; zoneName: string; foundDate: string; color: string | null; status: string };
  const filterKey = `${category}|${zone}`;
  // The key makes a stale answer from the last filter unusable, so no reset is needed.
  const [result, setResult] = useState<{ key: string; items: FoundRow[] } | null>(null);
  const items = result?.key === filterKey ? result.items : null;
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    const params = new URLSearchParams();
    if (category) params.set('category', category);
    if (zone) params.set('zone', zone);
    api<{ items: FoundRow[] }>(`/api/public/found?${params.toString()}`)
      .then((data) => {
        if (alive) setResult({ key: filterKey, items: data.items ?? [] });
      })
      .catch((err: Error) => {
        if (alive) setError(err.message);
      });
    return () => {
      alive = false;
    };
  }, [category, zone, filterKey]);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Check found items</h1>
          <p className="page-sub">
            This list shows only the category, zone, colour and the date the desk logged the item. Photos and private
            details stay at the desk.
          </p>
        </div>
        <Btn onClick={() => navigate('/reports/new')}>Report a lost item</Btn>
      </div>

      <Card tone="plain">
        <div className="filters">
          <Field label="Category">
            <Select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {CATEGORIES.map((option) => (
                <option key={option} value={option}>
                  {CATEGORY_LABEL[option]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Zone">
            <Select value={zone} onChange={(e) => setZone(e.target.value)}>
              <option value="">All zones</option>
              {me.zones.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Card>

      {error && <div className="notice notice-warn">{error}</div>}
      {!items && !error && <Spinner label="Checking the shelf" />}

      {items && items.length === 0 && (
        <Card>
          <Empty
            title="Nothing on the shelf matches this filter"
            sub={
              <>
                Try a wider filter, or check again in a day or two. New items reach the desk every day. If your item is
                valuable, file a report so the desk checks every new item against it.
              </>
            }
            action={
              <div className="row" style={{ justifyContent: 'center' }}>
                <Btn onClick={() => navigate('/reports/new')}>File a lost report</Btn>
                <Btn variant="secondary" onClick={() => { setCategory(''); setZone(''); }}>
                  Clear filters
                </Btn>
              </div>
            }
          />
        </Card>
      )}

      {items && items.length > 0 && (
        <div className="list">
          {items.map((item) => (
            <article className="list-row" key={item.refCode}>
              <div>
                <div className="list-title">
                  {categoryLabel(item.category)}
                  <span className="mono muted"> · {item.refCode}</span>
                </div>
                <div className="list-meta">
                  <span>Zone: {item.zoneName}</span>
                  <span>Found on {fmtDate(item.foundDate, me.venueTimezone)}</span>
                  {item.color && !isSensitive(item.category) && <span>Colour: {item.color}</span>}
                </div>
              </div>
              <Badge tone="blue">In storage</Badge>
            </article>
          ))}
        </div>
      )}

      <p className="small muted">
        The desk never shows a photo or a full description here. Anyone can read this page. Ask at the desk with a photo
        ID to claim an item.
      </p>
    </div>
  );
}

function NotificationsPage({ tz }: { tz: string }) {
  const [rows, setRows] = useState<NotificationRow[] | null>(null);
  const [error, setError] = useState('');
  const toast = useToast();

  const load = useCallback(() => {
    api<{ notifications: NotificationRow[] }>('/api/notifications')
      .then((data) => setRows(data.notifications))
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(load, [load]);

  const markAll = async () => {
    try {
      await api('/api/notifications/read-all', { method: 'POST', body: '{}' });
      toast.push('All messages marked as read.');
      load();
    } catch (err) {
      toast.push((err as Error).message, 'error');
    }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Messages</h1>
          <p className="page-sub">The desk writes here when it checks a possible item and when an item is ready.</p>
        </div>
        {rows && rows.some((row) => row.read === 0) && (
          <Btn variant="secondary" onClick={() => void markAll()}>
            Mark all read
          </Btn>
        )}
      </div>

      {error && <div className="notice notice-warn">{error}</div>}
      {!rows && !error && <Spinner label="Loading messages" />}
      {rows && rows.length === 0 && (
        <Empty title="No messages yet" sub="You get a message here when the desk starts a review on your report." />
      )}

      {rows && rows.length > 0 && (
        <div className="list">
          {rows.map((row) => (
            <article className="list-row" key={row.id}>
              <div>
                <div className="list-title">
                  {row.read === 0 && <Badge tone="teal">New</Badge>} {row.body}
                </div>
                <div className="list-meta">
                  <span>{fmtDateTime(row.createdAt, tz)}</span>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export function PrivacyPage() {
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Privacy note</h1>
          <p className="page-sub">Short and plain. This is a prototype, not a legal policy.</p>
        </div>
        <Btn variant="secondary" onClick={() => navigate('/')}>
          Back
        </Btn>
      </div>
      <Card>
        <h3>What the desk stores</h3>
        <p className="muted">
          Your name and email come from your sign-in account. Your report holds the category, title, description, brand,
          colour, zone, approximate time and the private details you type.
        </p>
        <h3 style={{ marginTop: 16 }}>Who can see it</h3>
        <p className="muted">
          Desk staff can read your report and its private details. No other owner can read it. The public found list shows
          only category, zone, colour (not for wallets, ID cards or documents) and the date.
        </p>
        <h3 style={{ marginTop: 16 }}>How long</h3>
        <p className="muted">The plan is 90 days for closed cases. This prototype has no automatic delete job yet.</p>
        <h3 style={{ marginTop: 16 }}>Deletion</h3>
        <p className="muted">Ask the desk in person to delete your report. Staff can close it today. A self-service delete is not built.</p>
        <h3 style={{ marginTop: 16 }}>What we never store</h3>
        <p className="muted">No ID numbers and no photos of ID cards. No card numbers and no cash amounts.</p>
      </Card>
    </div>
  );
}
