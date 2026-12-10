import {
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useId,
  useMemo,
  useState,
  type ButtonHTMLAttributes,
  type ReactElement,
  type ReactNode,
} from 'react';
import { STATUS_LABEL } from './types';

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(' ');
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'teal';

export function Btn({
  variant = 'primary',
  size = 'md',
  block,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; block?: boolean }) {
  return (
    <button className={cx('btn', `btn-${variant}`, `btn-${size}`, block && 'btn-block', className)} {...rest}>
      {children}
    </button>
  );
}

export function Card({
  title,
  sub,
  action,
  children,
  className,
  tone,
}: {
  title?: ReactNode;
  sub?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
  tone?: 'default' | 'accent' | 'plain';
}) {
  return (
    <section className={cx('card', tone === 'accent' && 'card-accent', tone === 'plain' && 'card-plain', className)}>
      {(title || action) && (
        <header className="card-head">
          <div>
            {title && <h2 className="card-title">{title}</h2>}
            {sub && <p className="card-sub">{sub}</p>}
          </div>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

const STATUS_TONE: Record<string, string> = {
  open: 'blue',
  in_review: 'amber',
  ready_for_pickup: 'teal',
  returned: 'green',
  closed: 'neutral',
  in_storage: 'blue',
  claim_in_review: 'amber',
  disposed: 'neutral',
  candidate: 'blue',
  dismissed: 'neutral',
  verified: 'green',
  rejected: 'red',
  strong: 'green',
  possible: 'amber',
  weak: 'neutral',
  none: 'neutral',
};

export function Badge({ tone, children }: { tone?: string; children: ReactNode }) {
  return <span className={cx('badge', `badge-${tone ?? 'neutral'}`)}>{children}</span>;
}

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONE[status] ?? 'neutral'}>{STATUS_LABEL[status] ?? status}</Badge>;
}

const FORM_TAGS = ['input', 'textarea', 'select'];

export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  const hintId = hint ? `${id}hint` : undefined;
  const errorId = error ? `${id}error` : undefined;
  // Only one of the two is rendered: the error replaces the hint.
  const describedBy = errorId ?? hintId ?? '';

  // Link the control to its hint and error, so a screen reader reads both.
  // TextInput, TextArea and Select forward unknown props to the real control.
  const element = isValidElement(children) ? (children as ReactElement<Record<string, unknown>>) : null;
  const isControl =
    element !== null &&
    (typeof element.type === 'function' || (typeof element.type === 'string' && FORM_TAGS.includes(element.type)));
  const control = isControl
    ? cloneElement(element, {
        'aria-describedby': describedBy || undefined,
        'aria-invalid': error ? true : undefined,
      })
    : children;

  return (
    <label className={cx('field', className)}>
      <span className="field-label">{label}</span>
      {control}
      {hint && !error && (
        <span className="field-hint" id={hintId}>
          {hint}
        </span>
      )}
      {error && (
        <span className="field-error" id={errorId} role="alert">
          {error}
        </span>
      )}
    </label>
  );
}

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  const { invalid, className, ...rest } = props;
  return <input className={cx('input', invalid && 'input-invalid', className)} aria-invalid={invalid || undefined} {...rest} />;
}

export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }) {
  const { invalid, className, ...rest } = props;
  return (
    <textarea className={cx('input', 'textarea', invalid && 'input-invalid', className)} aria-invalid={invalid || undefined} {...rest} />
  );
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }) {
  const { invalid, className, children, ...rest } = props;
  return (
    <select className={cx('input', 'select', invalid && 'input-invalid', className)} aria-invalid={invalid || undefined} {...rest}>
      {children}
    </select>
  );
}

export function Empty({ title, sub, action }: { title: string; sub?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {sub && <p className="empty-sub">{sub}</p>}
      {action}
    </div>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="spinner" role="status">
      <span className="spinner-dot" />
      <span>{label}…</span>
    </div>
  );
}

export function Stat({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {note && <span className="stat-note">{note}</span>}
    </div>
  );
}

export function ScoreBadge({ score, band }: { score: number; band?: string }) {
  return (
    <span className={cx('score', `score-${band ?? 'none'}`)} aria-label={`Score ${score} out of 100`}>
      {score}
    </span>
  );
}

export const DISCLAIMER = 'A score is a shortlist, not proof of ownership.';

export function Disclaimer() {
  return <p className="disclaimer">{DISCLAIMER}</p>;
}

interface ToastValue {
  push: (message: string, tone?: 'ok' | 'error') => void;
}

const ToastCtx = createContext<ToastValue>({ push: () => undefined });

interface ToastItem {
  id: number;
  message: string;
  tone: 'ok' | 'error';
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const push = useCallback((message: string, tone: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.random();
    setItems((current) => [...current, { id, message, tone }]);
    window.setTimeout(() => {
      setItems((current) => current.filter((item) => item.id !== id));
    }, 5000);
  }, []);

  const value = useMemo(() => ({ push }), [push]);

  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div className="toasts" aria-live="polite">
        {items.map((item) => (
          <div
            key={item.id}
            className={cx('toast', `toast-${item.tone}`)}
            role={item.tone === 'error' ? 'alert' : 'status'}
          >
            {item.message}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  return useContext(ToastCtx);
}

export function useSelectId() {
  return useId();
}
