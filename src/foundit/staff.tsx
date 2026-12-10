import { useCallback, useEffect, useMemo, useState } from 'react';
import { navigate } from '../router';
import {
  api,
  ApiError,
  fileToPhoto,
  fmtDate,
  fmtDateTime,
  localInput,
  type AuditEntry,
  type CaseDetail,
  type Dashboard,
  type FoundDetail,
  type FoundRow,
  type Me,
  type QueueMatch,
} from './api';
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
  StatusBadge,
  TextArea,
  TextInput,
  useToast,
} from './ui';
import { CATEGORIES, CATEGORY_LABEL, categoryLabel, isSensitive } from './types';

interface StaffProps {
  me: Me;
  parts: string[];
}

export function StaffApp({ me, parts }: StaffProps) {
  const [page, id] = parts;

  if (page === 'intake') return <IntakePage me={me} />;
  if (page === 'found') return <FoundPage me={me} />;
  if (page === 'queue') return <QueuePage />;
  if (page === 'case' && id) return <CasePage me={me} caseId={id} />;
  if (page === 'dashboard') return <DashboardPage me={me} />;
  if (page === 'demo') return <DemoPage />;
  if (page === 'audit') return <AuditPage me={me} />;

  return <QueuePage />;
}

// ---------- queue ----------

function QueuePage() {
  const [rows, setRows] = useState<QueueMatch[] | null>(null);
  const [showWeak, setShowWeak] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api<{ matches: QueueMatch[] }>('/api/matches?status=candidate')
      .then((data) => setRows(data.matches))
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(load, [load]);

  const visible = useMemo(() => (rows ?? []).filter((row) => showWeak || row.score >= 50), [rows, showWeak]);
  const weakCount = (rows ?? []).filter((row) => row.score < 50).length;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Candidate queue</h1>
          <p className="page-sub">
            Every row is a rule-based suggestion from stored facts. Open a case, then verify the claim in person at the
            desk.
          </p>
        </div>
        <Btn onClick={() => navigate('/staff/intake')}>Log a found item</Btn>
      </div>

      <Disclaimer />

      {error && <div className="notice notice-warn">{error}</div>}
      {!rows && !error && <Spinner label="Ranking candidates" />}

      {rows && rows.length === 0 && (
        <Empty
          title="No candidates yet"
          sub="Candidates appear when a lost report and a found item share a category and a plausible time. Log a found item or ask an owner to file a report."
          action={<Btn onClick={() => navigate('/staff/intake')}>Log a found item</Btn>}
        />
      )}

      {rows && rows.length > 0 && (
        <>
          <div className="row-between">
            <span className="small muted">
              {rows.length} candidate{rows.length === 1 ? '' : 's'} · strongest first
            </span>
            <label className="check small">
              <input type="checkbox" checked={showWeak} onChange={(e) => setShowWeak(e.target.checked)} />
              Show weak candidates (30–49) · {weakCount}
            </label>
          </div>

          {visible.length === 0 && (
            <p className="muted small">No strong or possible candidates. Show weak candidates to see all pairs above 30.</p>
          )}

          <div className="stack">
            {visible.map((row) => (
              <Card key={row.id}>
                <div className="row-between">
                  <div className="row" style={{ gap: 14 }}>
                    <ScoreBadge score={row.score} band={row.reasons.band} />
                    <div>
                      <div className="list-title">
                        {row.lost.title} <span className="muted mono">vs</span> {row.found.title}
                      </div>
                      <div className="list-meta">
                        <span>Lost {row.lost.refCode} · {categoryLabel(row.lost.category)} · {row.lost.zoneName}</span>
                        <span>Found {row.found.refCode} · {row.found.zoneName}</span>
                        {row.found.hasPhoto && <Badge tone="neutral">Photo</Badge>}
                      </div>
                    </div>
                  </div>
                  <Btn variant="secondary" onClick={() => navigate(`/staff/case/${row.id}`)}>
                    Open case
                  </Btn>
                </div>
                <SignalList reasons={row.reasons} />
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function SignalList({ reasons }: { reasons: QueueMatch['reasons'] }) {
  const signals = reasons.signals ?? [];
  if (signals.length === 0) return null;
  return (
    <ul className="signals">
      {signals.map((signal) => (
        <li key={signal.signal} className={signal.value === null ? 'signal signal-off' : 'signal'}>
          <span>{signal.signal}</span>
          <span className="signal-bar" aria-hidden="true">
            <span style={{ width: `${Math.round((signal.value ?? 0) * 100)}%` }} />
          </span>
          <span className="signal-points">{signal.value === null ? '—' : signal.points.toFixed(1)}</span>
          <span style={{ gridColumn: '1 / -1', marginTop: -2 }}>{signal.note}</span>
        </li>
      ))}
    </ul>
  );
}

// ---------- intake ----------

function LabelSheet({
  refCode,
  foundAt,
  category,
  zoneName,
  me,
}: {
  refCode: string;
  foundAt: string;
  category: string;
  zoneName: string;
  me: Me;
}) {
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="label-sheet">
        <div className="label-ref">{refCode}</div>
        <div className="label-line">
          <span>Category</span>
          <strong>{categoryLabel(category)}</strong>
        </div>
        <div className="label-line">
          <span>Found on</span>
          <strong>{fmtDate(foundAt, me.venueTimezone)}</strong>
        </div>
        <div className="label-line">
          <span>Zone</span>
          <strong>{zoneName}</strong>
        </div>
        <div className="label-line">
          <span>Desk</span>
          <strong>{me.deskName}</strong>
        </div>
      </div>
      <Btn variant="secondary" size="sm" onClick={() => window.print()}>
        Print shelf label
      </Btn>
    </div>
  );
}

interface IntakeState {
  category: string;
  title: string;
  description: string;
  brand: string;
  color: string;
  zoneId: string;
  foundAt: string;
  storageLocation: string;
  privateNotes: string;
}

function IntakePage({ me }: { me: Me }) {
  const [mode, setMode] = useState<'full' | 'quick'>('full');
  const [form, setForm] = useState<IntakeState>({
    category: 'electronics',
    title: '',
    description: '',
    brand: '',
    color: '',
    zoneId: me.zones[0]?.id ?? '',
    foundAt: localInput(),
    storageLocation: '',
    privateNotes: '',
  });
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState('');
  const [aiFields, setAiFields] = useState<Record<string, boolean>>({});
  const [aiBusy, setAiBusy] = useState(false);
  const [aiNote, setAiNote] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ refCode: string; category: string; foundAt: string; zoneName: string } | null>(null);
  const toast = useToast();

  const sensitive = isSensitive(form.category);

  const set = <K extends keyof IntakeState>(key: K, value: IntakeState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setAiFields((current) => ({ ...current, [key]: false }));
  };

  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoError('');
    setAiNote('');
    try {
      const dataUrl = await fileToPhoto(file);
      setPhoto(dataUrl);
    } catch (err) {
      setPhotoError((err as Error).message);
    }
  };

  const autofill = async () => {
    if (!photo) {
      setAiNote('Add a photo first.');
      return;
    }
    setAiBusy(true);
    setAiNote('');
    try {
      const result = await api<{ category: string; color: string | null; brand: string | null; description: string }>(
        '/api/vision/autofill',
        { method: 'POST', body: JSON.stringify({ photo, category: form.category }) },
      );
      setForm((current) => ({
        ...current,
        category: result.category,
        color: result.color ?? current.color,
        brand: result.brand ?? current.brand,
        description: result.description || current.description,
      }));
      setAiFields({ category: true, color: Boolean(result.color), brand: Boolean(result.brand), description: Boolean(result.description) });
      setAiNote('AI-suggested, please check every field before you save.');
    } catch (err) {
      const message = (err as Error).message;
      setAiNote(message || 'Auto-fill unavailable. Enter details manually.');
    } finally {
      setAiBusy(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setFields({});
    const quickLog = mode === 'quick';
    const payload: Record<string, unknown> = {
      quickLog,
      category: form.category,
      zoneId: form.zoneId,
      foundAt: new Date(form.foundAt).toISOString(),
    };
    if (!quickLog) {
      Object.assign(payload, {
        title: form.title,
        description: form.description,
        brand: form.brand,
        color: form.color,
        storageLocation: form.storageLocation,
        privateNotes: form.privateNotes,
        aiSuggested: Object.values(aiFields).some(Boolean),
      });
    }
    if (photo && !sensitive) payload.photo = photo;

    try {
      const result = await api<{ refCode: string }>('/api/found-items', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const zoneName = me.zones.find((zone) => zone.id === form.zoneId)?.name ?? '';
      setSaved({ refCode: result.refCode, category: form.category, foundAt: new Date(form.foundAt).toISOString(), zoneName });
      toast.push(`${result.refCode} logged. Matching ran against open reports.`);
    } catch (err) {
      const apiError = err as ApiError;
      setFields(apiError.fields ?? {});
      setError(apiError.message);
      toast.push(apiError.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  if (saved) {
    return (
      <div className="stack">
        <div className="page-head">
          <div>
            <h1>{saved.refCode} logged</h1>
            <p className="page-sub">The desk list now holds this item. Matching already ran.</p>
          </div>
        </div>
        <div className="grid-2">
          <Card title="Shelf label" sub="Print this label and put it with the item.">
            <LabelSheet
              refCode={saved.refCode}
              foundAt={saved.foundAt}
              category={saved.category}
              zoneName={saved.zoneName}
              me={me}
            />
          </Card>
          <Card title="Next steps">
            <p className="muted">Check the candidate queue for new pairs.</p>
            <div className="row">
              <Btn onClick={() => navigate('/staff/queue')}>Open the queue</Btn>
              <Btn variant="secondary" onClick={() => { setSaved(null); setPhoto(null); setAiFields({}); setAiNote(''); }}>
                Log another item
              </Btn>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Log a found item</h1>
          <p className="page-sub">Put distinctive details in Private notes, not Description. Private notes stay at the desk.</p>
        </div>
      </div>

      <div className="intake-tabs" role="group" aria-label="Intake mode">
        <button
          type="button"
          aria-pressed={mode === 'full'}
          className={mode === 'full' ? 'tab active' : 'tab'}
          onClick={() => setMode('full')}
        >
          Full form
        </button>
        <button
          type="button"
          aria-pressed={mode === 'quick'}
          className={mode === 'quick' ? 'tab active' : 'tab'}
          onClick={() => setMode('quick')}
        >
          Quick log
        </button>
      </div>

      {error && <div className="notice notice-warn">{error}</div>}

      <form onSubmit={submit}>
        <Card>
          <div className="form-grid">
            <div className="span-2">
              {sensitive ? (
                <div className="notice notice-warn">
                  Do not photograph IDs, wallets or documents. Log category, zone and storage location only.
                </div>
              ) : (
                <Field
                  label="Photo"
                  hint="JPEG, PNG or WebP. The desk keeps the photo private and strips location data."
                  error={photoError}
                >
                  <div className="photo-drop">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => void onPhoto(e.target.files?.[0])}
                    />
                    {photo && (
                      <img src={photo} alt="Preview of the chosen item" className="photo-preview" loading="lazy" decoding="async" />
                    )}
                    {photo && (
                      <div className="row">
                        <Btn type="button" size="sm" variant="ghost" onClick={() => setPhoto(null)}>
                          Remove photo
                        </Btn>
                        <Btn type="button" size="sm" variant="secondary" onClick={() => void autofill()} disabled={aiBusy || !me.visionEnabled}>
                          {aiBusy ? 'Reading the photo…' : 'Auto-fill from photo'}
                        </Btn>
                        {!me.visionEnabled && <span className="tiny muted">Auto-fill is off. The server has no vision key.</span>}
                      </div>
                    )}
                    {aiNote && <p className="small" style={{ marginTop: 8, marginBottom: 0 }}>{aiNote}</p>}
                  </div>
                </Field>
              )}
            </div>

            <Field label={<>Category{aiFields.category && <span className="ai-tag">AI-suggested, check</span>}</>} error={fields.category}>
              <Select value={form.category} onChange={(e) => set('category', e.target.value)} invalid={Boolean(fields.category)}>
                {CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {CATEGORY_LABEL[category]}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Zone where it was found" error={fields.zoneId}>
              <Select value={form.zoneId} onChange={(e) => set('zoneId', e.target.value)} invalid={Boolean(fields.zoneId)}>
                {me.zones.map((zone) => (
                  <option key={zone.id} value={zone.id}>
                    {zone.name}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Found date and time" error={fields.foundAt}>
              <TextInput
                type="datetime-local"
                value={form.foundAt}
                onChange={(e) => set('foundAt', e.target.value)}
                invalid={Boolean(fields.foundAt)}
              />
            </Field>

            {mode === 'full' && (
              <>
                <Field label="Short title" error={fields.title} hint="Example: Black Lenovo ThinkPad laptop">
                  <TextInput value={form.title} onChange={(e) => set('title', e.target.value)} maxLength={120} invalid={Boolean(fields.title)} />
                </Field>

                <Field label={<>Brand{aiFields.brand && <span className="ai-tag">AI-suggested</span>}</>}>
                  <TextInput value={form.brand} onChange={(e) => set('brand', e.target.value)} maxLength={60} />
                </Field>

                <Field label={<>Colour{aiFields.color && <span className="ai-tag">AI-suggested</span>}</>}>
                  <TextInput value={form.color} onChange={(e) => set('color', e.target.value)} maxLength={40} />
                </Field>

                <Field label="Storage location" hint="Shelf or box. This stays at the desk.">
                  <TextInput
                    value={form.storageLocation}
                    onChange={(e) => set('storageLocation', e.target.value)}
                    placeholder="Shelf A, box 3"
                    maxLength={120}
                  />
                </Field>

                <Field
                  label={<>Description{aiFields.description && <span className="ai-tag">AI-suggested</span>}</>}
                  className="span-2"
                  hint="Only the outside look. Do not put the sticker or serial number here."
                >
                  <TextArea
                    value={form.description}
                    onChange={(e) => set('description', e.target.value)}
                    placeholder="Black laptop in a black sleeve with a charger."
                    maxLength={1000}
                  />
                </Field>

                <Field
                  label="Private notes"
                  className="span-2"
                  hint="Staff only. Marks, serial numbers and contents. Never shown to the public or in a message."
                >
                  <TextArea
                    value={form.privateNotes}
                    onChange={(e) => set('privateNotes', e.target.value)}
                    placeholder="Red panda sticker on the lid. Serial ends 4471."
                    maxLength={1000}
                  />
                </Field>
              </>
            )}
          </div>

          <div className="row" style={{ marginTop: 16 }}>
            <Btn type="submit" size="lg" disabled={busy}>
              {busy ? 'Saving…' : mode === 'quick' ? 'Quick log item' : 'Save found item'}
            </Btn>
            <Btn type="button" variant="secondary" onClick={() => navigate('/staff/found')}>
              Cancel
            </Btn>
          </div>
        </Card>
      </form>
    </div>
  );
}

// ---------- found items list ----------

function FoundPage({ me }: { me: Me }) {
  const [rows, setRows] = useState<FoundRow[] | null>(null);
  const [count, setCount] = useState(0);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [zoneId, setZoneId] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [selected, setSelected] = useState<FoundDetail | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (category) params.set('category', category);
      if (zoneId) params.set('zone', zoneId);
      if (status) params.set('status', status);
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      api<{ items: FoundRow[]; count: number }>(`/api/found-items?${params.toString()}`)
        .then((data) => {
          setRows(data.items);
          setCount(data.count);
          setError('');
        })
        .catch((err: Error) => setError(err.message));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [q, category, zoneId, status, from, to]);

  const openItem = async (id: string) => {
    try {
      const detail = await api<FoundDetail>(`/api/found-items/${id}`);
      setSelected(detail);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Found items</h1>
          <p className="page-sub">Every item the desk holds. Search text, then filter. Photos and private notes stay here.</p>
        </div>
        <Btn onClick={() => navigate('/staff/intake')}>Log a found item</Btn>
      </div>

      <Card tone="plain">
        <div className="filters">
          <Field label="Search">
            <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ref code, title or brand" />
          </Field>
          <Field label="Category">
            <Select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All</option>
              {CATEGORIES.map((option) => (
                <option key={option} value={option}>
                  {CATEGORY_LABEL[option]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Zone">
            <Select value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
              <option value="">All</option>
              {me.zones.map((zone) => (
                <option key={zone.id} value={zone.id}>
                  {zone.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Status">
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All</option>
              <option value="in_storage">In storage</option>
              <option value="claim_in_review">Claim in review</option>
              <option value="ready_for_pickup">Ready for pickup</option>
              <option value="returned">Returned</option>
              <option value="disposed">Disposed</option>
            </Select>
          </Field>
          <Field label="Found from">
            <TextInput type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="Found to">
            <TextInput type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
      </Card>

      {error && <div className="notice notice-warn">{error}</div>}
      {!rows && !error && <Spinner label="Loading the shelf" />}

      {rows && (
        <>
          <p className="small muted">
            {count} item{count === 1 ? '' : 's'} match this filter.
          </p>
          {rows.length === 0 && (
            <Empty
              title="No items match this filter"
              sub="Clear a filter, or log a new item."
              action={<Btn onClick={() => navigate('/staff/intake')}>Log a found item</Btn>}
            />
          )}
          {rows.length > 0 && (
            <div className="list">
              {rows.map((row) => (
                <article className="list-row" key={row.id}>
                  <div>
                    <div className="list-title">
                      {row.title}
                      <span className="mono muted"> · {row.ref_code}</span>
                    </div>
                    <div className="list-meta">
                      <span>{categoryLabel(row.category)}</span>
                      <span>{row.zone_name}</span>
                      <span>Found {fmtDate(row.found_at, me.venueTimezone)}</span>
                      {row.has_photo ? <Badge tone="neutral">Photo</Badge> : <span>No photo</span>}
                      {row.quick_log === 1 && <Badge tone="neutral">Quick log</Badge>}
                    </div>
                  </div>
                  <div className="row">
                    <StatusBadge status={row.status} />
                    <Btn size="sm" variant="secondary" onClick={() => void openItem(row.id)}>
                      Open
                    </Btn>
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}

      {selected && (
        <Card
          title={`${selected.item.ref_code} · ${selected.item.title}`}
          sub={`${categoryLabel(selected.item.category)} · ${selected.item.zone_name} · found ${fmtDateTime(selected.item.found_at, me.venueTimezone)}`}
          action={<Btn size="sm" variant="ghost" onClick={() => setSelected(null)}>Close</Btn>}
        >
          <div className="grid-2">
            <div>
              <p>{selected.item.description || <span className="muted">No public description.</span>}</p>
              <p className="small muted">
                Storage: {selected.item.storage_location || 'not recorded'} · Status:{' '}
                {selected.item.status.replace(/_/g, ' ')} · Zone: {selected.item.zone_name}
              </p>
              <div className="private-box">
                <span className="private-label">Private notes · staff only</span>
                {selected.privateNotes || <span className="muted">No private notes.</span>}
              </div>
            </div>
            <div>
              {selected.photoUrl ? (
                <>
                  <img
                    className="photo"
                    src={selected.photoUrl}
                    alt={`Item ${selected.item.ref_code}`}
                    loading="lazy"
                    decoding="async"
                  />
                  <p className="tiny muted">Photo hash: {selected.item.photo_hash?.slice(0, 16) ?? '—'}</p>
                </>
              ) : (
                <div className="notice notice-quiet">No photo stored for this item.</div>
              )}
              <div style={{ marginTop: 14 }}>
                <LabelSheet
                  refCode={selected.item.ref_code}
                  foundAt={selected.item.found_at}
                  category={selected.item.category}
                  zoneName={selected.item.zone_name}
                  me={me}
                />
              </div>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

// ---------- case ----------

const ACTION_LABEL: Record<string, string> = {
  'match.start_review': 'Review started',
  'match.dismiss': 'Candidate dismissed',
  'match.verify': 'Ownership verified in person',
  'match.reject': 'Claim rejected',
  'match.ready_for_pickup': 'Ready for pickup',
  'match.return': 'Handover recorded, case closed',
  'found_item.logged': 'Found item logged',
  'lost_report.created': 'Lost report filed',
  'lost_report.updated': 'Lost report edited',
  'lost_report.closed': 'Report closed',
};

function CasePage({ me, caseId }: { me: Me; caseId: string }) {
  const [data, setData] = useState<CaseDetail | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [pickupWindow, setPickupWindow] = useState('Mon to Fri, 10:00 to 17:00, at the desk');
  const [handedToName, setHandedToName] = useState('');
  const [idChecked, setIdChecked] = useState(false);
  const [handoverNotes, setHandoverNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const load = useCallback(() => {
    api<CaseDetail>(`/api/cases/${caseId}`)
      .then(setData)
      .catch((err: Error) => setError(err.message));
  }, [caseId]);

  useEffect(load, [load]);

  const act = async (action: string) => {
    setBusy(true);
    try {
      const payload: Record<string, unknown> = { action, note, pickupWindow };
      if (action === 'return') payload.handover = { handedToName, idChecked, notes: handoverNotes };
      const result = await api<{ message: string }>(`/api/matches/${caseId}/transition`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      toast.push(result.message);
      setNote('');
      setHandedToName('');
      setHandoverNotes('');
      setIdChecked(false);
      load();
    } catch (err) {
      toast.push((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  if (error) {
    return (
      <Card title="Case not available">
        <p className="muted">{error}</p>
        <Btn onClick={() => navigate('/staff/queue')}>Back to the queue</Btn>
      </Card>
    );
  }

  if (!data) return <Spinner label="Loading the case" />;

  const { match, lost, found } = data;
  const history = data.history.slice().reverse();

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Case {match.id.slice(0, 8)}</h1>
          <p className="page-sub">
            {lost.refCode} · {categoryLabel(lost.category)} · score {match.score}/100 ·{' '}
            {match.status.replace(/_/g, ' ')}
          </p>
        </div>
        <div className="row">
          <StatusBadge status={match.status} />
          <Btn variant="secondary" onClick={() => navigate('/staff/queue')}>
            Back to queue
          </Btn>
        </div>
      </div>

      <Disclaimer />

      <div className="case-grid">
        <Card title="Owner's report" sub={`${lost.refCode} · lost ${fmtDateTime(lost.lostAt, me.venueTimezone)}`}>
          <p className="list-title">{lost.title}</p>
          <p className="small muted">
            {lost.zoneName} · {lost.brand ?? 'No brand'} · {lost.color ?? 'No colour'}
          </p>
          <p>{lost.description || <span className="muted">No description.</span>}</p>
          <div className="private-box">
            <span className="private-label">Private details · owner and staff only</span>
            {lost.privateDetails || <span className="muted">No private details given.</span>}
          </div>
          <p className="small muted" style={{ marginTop: 10 }}>
            Status: {lost.status.replace(/_/g, ' ')}
          </p>
        </Card>

        <Card title="Found item" sub={`${found.refCode} · found ${fmtDateTime(found.foundAt, me.venueTimezone)}`}>
          <p className="list-title">{found.title}</p>
          <p className="small muted">
            {found.zoneName} · {found.brand ?? 'No brand'} · {found.color ?? 'No colour'} · storage{' '}
            {found.storageLocation || 'not recorded'}
          </p>
          <p>{found.description || <span className="muted">No description.</span>}</p>
          <div className="private-box">
            <span className="private-label">Private notes · staff only</span>
            {data.privateNotes || <span className="muted">No private notes.</span>}
          </div>
          {data.photoUrl ? (
            <img className="photo" src={data.photoUrl} alt={`Item ${found.refCode}`} loading="lazy" decoding="async" />
          ) : (
            <div className="notice notice-quiet" style={{ marginTop: 12 }}>
              No photo stored. {isSensitive(lost.category) ? 'Sensitive category: do not photograph IDs.' : ''}
            </div>
          )}
        </Card>
      </div>

      <Card title="Why this pair" sub="Rule-based signals from stored facts.">
        <SignalList reasons={match.reasons} />
        {(match.reasons.caps ?? []).map((cap) => (
          <p key={cap} className="small muted">
            Cap applied: {cap}
          </p>
        ))}
        <p className="small muted">
          {match.reasons.activeSignals ?? 0} active signal{(match.reasons.activeSignals ?? 0) === 1 ? '' : 's'}.
        </p>
      </Card>

      <Card title="Desk actions" sub="Verification is in person. The app never approves a claim on its own.">
        {match.status === 'candidate' && (
          <div className="stack">
            <div className="notice notice-info">
              Check the owner's private details against the item at the desk. Start a review only after the owner arrives.
            </div>
            <div className="row">
              <Btn disabled={busy} onClick={() => void act('start_review')}>
                Start review
              </Btn>
              <Btn variant="secondary" disabled={busy} onClick={() => void act('dismiss')}>
                Dismiss candidate
              </Btn>
            </div>
          </div>
        )}

        {match.status === 'in_review' && (
          <div className="stack">
            <Field label="Note (required)" hint="What did you check in person? Serial number, wallpaper, contents.">
              <TextArea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
            </Field>
            <div className="row">
              <Btn variant="teal" disabled={busy} onClick={() => void act('verify')}>
                Ownership verified
              </Btn>
              <Btn variant="danger" disabled={busy} onClick={() => void act('reject')}>
                Reject claim
              </Btn>
            </div>
          </div>
        )}

        {match.status === 'verified' && (
          <div className="stack">
            <Field label="Pickup window (required)">
              <TextInput value={pickupWindow} onChange={(e) => setPickupWindow(e.target.value)} maxLength={200} />
            </Field>
            <div className="row">
              <Btn disabled={busy} onClick={() => void act('ready_for_pickup')}>
                Mark ready for pickup
              </Btn>
            </div>
          </div>
        )}

        {match.status === 'ready_for_pickup' && (
          <div className="stack">
            <div className="notice notice-info">Record the handover when the owner collects the item. Do not store ID numbers.</div>
            <div className="form-grid">
              <Field label="Collected by (full name)">
                <TextInput value={handedToName} onChange={(e) => setHandedToName(e.target.value)} maxLength={120} />
              </Field>
              <Field label="Handover notes">
                <TextInput value={handoverNotes} onChange={(e) => setHandoverNotes(e.target.value)} maxLength={500} />
              </Field>
            </div>
            <label className="check">
              <input type="checkbox" checked={idChecked} onChange={(e) => setIdChecked(e.target.checked)} />
              <span>I checked a photo ID. I did not record the ID number.</span>
            </label>
            <div className="row">
              <Btn variant="teal" disabled={busy || !handedToName.trim()} onClick={() => void act('return')}>
                Record handover and close case
              </Btn>
            </div>
          </div>
        )}

        {['returned', 'rejected', 'dismissed'].includes(match.status) && (
          <p className="muted">This case is {match.status}. No further desk action is possible.</p>
        )}
      </Card>

      {data.handover && (
        <Card title="Handover record">
          <p>
            Collected by <strong>{data.handover.handed_to_name}</strong> on{' '}
            {fmtDateTime(data.handover.handed_at, me.venueTimezone)}.
          </p>
          <p className="small muted">
            Photo ID checked: {data.handover.id_checked === 1 ? 'yes' : 'no'}. No ID number is stored.
          </p>
          {data.handover.notes && <p className="small">{data.handover.notes}</p>}
        </Card>
      )}

      <Card title="Case history" sub="Every step writes an audit row.">
        {history.length === 0 ? (
          <p className="muted">No history yet.</p>
        ) : (
          <ul className="history">
            {history.map((entry) => {
              let detail = '';
              try {
                const parsed = JSON.parse(entry.details) as { note?: string; to?: string };
                detail = parsed.note
                  ? `Note: ${parsed.note}`
                  : parsed.to
                    ? `Now ${parsed.to.replace(/_/g, ' ')}`
                    : '';
              } catch {
                detail = '';
              }
              return (
                <li key={entry.id}>
                  <span className="muted">{fmtDateTime(entry.createdAt, me.venueTimezone)}</span>
                  <span>
                    <strong>{ACTION_LABEL[entry.action] ?? entry.action}</strong>
                    {detail ? ` · ${detail}` : ''}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

// ---------- dashboard ----------

function DashboardPage({ me }: { me: Me }) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState('');
  const [includeDemo, setIncludeDemo] = useState(false);

  useEffect(() => {
    api<Dashboard>(`/api/dashboard?includeDemo=${includeDemo ? '1' : '0'}`)
      .then(setData)
      .catch((err: Error) => setError(err.message));
  }, [includeDemo]);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Desk numbers</h1>
          <p className="page-sub">Every number is one SQL query over stored rows. No estimates.</p>
        </div>
        <label className="check">
          <input type="checkbox" checked={includeDemo} onChange={(e) => setIncludeDemo(e.target.checked)} />
          <span>Include demo data</span>
        </label>
      </div>

      {error && <div className="notice notice-warn">{error}</div>}
      {!data && !error && <Spinner label="Counting rows" />}

      {data && (
        <>
          <div className="grid-4">
            <div className="stat">
              <span className="stat-label">Items logged</span>
              <span className="stat-value">{data.itemsLogged}</span>
              <span className="stat-note">Found items in the database</span>
            </div>
            <div className="stat">
              <span className="stat-label">Items returned</span>
              <span className="stat-value">{data.itemsReturned}</span>
              <span className="stat-note">Found items with a recorded handover</span>
            </div>
            <div className="stat">
              <span className="stat-label">Return rate</span>
              <span className="stat-value">{data.returnRate}%</span>
              <span className="stat-note">Returned ÷ logged</span>
            </div>
            <div className="stat">
              <span className="stat-label">Median hours to return</span>
              <span className="stat-value">{data.medianHours === null ? '—' : data.medianHours}</span>
              <span className="stat-note">Hand-in to handover</span>
            </div>
          </div>

          {data.itemsLogged === 0 ? (
            <Card>
              <Empty
                title={data.demoItems > 0 ? 'No real items yet' : 'No items yet'}
                sub={
                  data.demoItems > 0
                    ? `All four numbers are zero because only ${data.demoItems} demo items are in the database. Tick "Include demo data" to count them, or log a real item.`
                    : 'All four numbers are zero because the database holds no found items. Log an item or load the demo data to see them move.'
                }
                action={
                  <div className="row" style={{ justifyContent: 'center' }}>
                    <Btn onClick={() => navigate('/staff/intake')}>Log a found item</Btn>
                    <Btn variant="secondary" onClick={() => navigate('/staff/demo')}>
                      Demo data
                    </Btn>
                  </div>
                }
              />
            </Card>
          ) : (
            <Card title="Desk load now">
              <div className="grid-2">
                <p>
                  <strong>{data.inStorage}</strong> items in storage
                </p>
                <p>
                  <strong>{data.openLost}</strong> lost reports open
                </p>
                <p>
                  <strong>{data.openCases}</strong> cases in review or verified
                </p>
              </div>
              <p className="small muted">
                Time zone: {me.venueTimezone}. These numbers say what happened. They do not prove the product brings
                items back faster. That needs one desk and one term of real use.
              </p>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

// ---------- demo ----------

function DemoPage() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const toast = useToast();

  const call = async (action: 'seed' | 'reset') => {
    setBusy(true);
    try {
      if (action === 'seed') {
        const data = await api<{ foundItems: number; lostReports: number }>('/api/demo/seed', { method: 'POST', body: '{}' });
        setResult(`Loaded ${data.foundItems} demo found items and ${data.lostReports} demo lost reports.`);
        toast.push('Demo data loaded.');
      } else {
        await api('/api/demo/reset', { method: 'POST', body: '{}' });
        setResult('Removed every demo row. Real rows are untouched.');
        toast.push('Demo data removed.');
      }
    } catch (err) {
      toast.push((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Demo data</h1>
          <p className="page-sub">
            These rows carry the demo flag, so the dashboard hides them by default. Use this screen before a demo.
          </p>
        </div>
      </div>

      <div className="grid-2">
        <Card title="What the demo set holds">
          <ul className="small muted">
            <li>A strong pair: a black Lenovo laptop lost and found in the Library.</li>
            <li>A near miss: a black HP laptop against a black Dell laptop in another zone.</li>
            <li>A brown wallet with private contents.</li>
            <li>An ID card with no photo.</li>
            <li>A navy backpack and a bunch of keys.</li>
            <li>One lost report with no candidate at all.</li>
          </ul>
        </Card>
        <Card title="Load or clear">
          <p className="muted small">Loading twice replaces the demo rows, so no duplicates appear.</p>
          <div className="row">
            <Btn disabled={busy} onClick={() => void call('seed')}>
              Load demo data
            </Btn>
            <Btn variant="danger" disabled={busy} onClick={() => void call('reset')}>
              Remove demo data
            </Btn>
          </div>
          {result && <div className="notice notice-info" style={{ marginTop: 12 }}>{result}</div>}
          <p className="tiny muted" style={{ marginTop: 12 }}>
            Seeded pairs match because we designed them to match. That is not evidence of accuracy.
          </p>
        </Card>
      </div>
    </div>
  );
}

// ---------- audit ----------

function AuditPage({ me }: { me: Me }) {
  const [rows, setRows] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ entries: AuditEntry[] }>('/api/audit')
      .then((data) => setRows(data.entries))
      .catch((err: Error) => setError(err.message));
  }, []);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1>Audit log</h1>
          <p className="page-sub">Insert only. The server writes each row. Nobody can edit or delete these records.</p>
        </div>
      </div>
      {error && <div className="notice notice-warn">{error}</div>}
      {!rows && !error && <Spinner label="Loading the log" />}
      {rows && rows.length === 0 && <Empty title="No events yet" />}
      {rows && rows.length > 0 && (
        <Card>
          <ul className="history">
            {rows.map((entry) => (
              <li key={entry.id}>
                <span className="muted">{fmtDateTime(entry.created_at, me.venueTimezone)}</span>
                <span>
                  <strong>{ACTION_LABEL[entry.action] ?? entry.action}</strong>
                  <span className="muted"> · {entry.entity_type} {entry.entity_id.slice(0, 8)}</span>
                  <br />
                  <span className="tiny muted">{entry.details}</span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
