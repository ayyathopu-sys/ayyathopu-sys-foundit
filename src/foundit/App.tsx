import { useEffect, useRef, useState } from 'react';
import { SignInWithFreebuff, SignOutButton, useFreebuffUser } from '@freebuff/auth/react';
import { navigate, useRoute } from '../router';
import { api, type Me } from './api';
import { Btn, Card, Spinner, ToastProvider } from './ui';
import { Icon, type IconName } from './icons';
import { OwnerApp } from './owner';
import { StaffApp } from './staff';

interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  match: (path: string) => boolean;
}

const OWNER_NAV: NavItem[] = [
  { href: '#/', label: 'My reports', icon: 'clipboard', match: (p) => p === '/' || p.startsWith('/reports') },
  { href: '#/found', label: 'Found items', icon: 'search', match: (p) => p.startsWith('/found') },
  { href: '#/notifications', label: 'Messages', icon: 'mail', match: (p) => p.startsWith('/notifications') },
];

const STAFF_NAV: NavItem[] = [
  { href: '#/staff/queue', label: 'Candidates', icon: 'target', match: (p) => p.startsWith('/staff/queue') || p.startsWith('/staff/case') },
  { href: '#/staff/found', label: 'Found items', icon: 'archive', match: (p) => p.startsWith('/staff/found') },
  { href: '#/staff/intake', label: 'Log item', icon: 'plus', match: (p) => p.startsWith('/staff/intake') },
  { href: '#/staff/dashboard', label: 'Numbers', icon: 'chart', match: (p) => p.startsWith('/staff/dashboard') },
  { href: '#/staff/demo', label: 'Demo data', icon: 'flask', match: (p) => p.startsWith('/staff/demo') },
  { href: '#/staff/audit', label: 'Audit log', icon: 'receipt', match: (p) => p.startsWith('/staff/audit') },
];

function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true">
        F
      </span>
      <div>
        <div className="brand-name">FoundIt</div>
        <div className="brand-sub">Lost &amp; Found desk</div>
      </div>
    </div>
  );
}

function Who({ me }: { me: Me }) {
  const name = me.user.name || me.user.email || 'Signed in';
  const initial = name.trim().charAt(0).toUpperCase();
  return (
    <div className="who">
      <span className="avatar" aria-hidden="true">
        {me.user.picture ? (
          <img src={me.user.picture} alt="" width={34} height={34} decoding="async" referrerPolicy="no-referrer" />
        ) : (
          initial
        )}
      </span>
      <div style={{ minWidth: 0 }}>
        <div className="who-name">{name}</div>
        <div className="tiny muted">{me.role === 'staff' ? 'Desk staff' : 'Owner account'}</div>
      </div>
    </div>
  );
}

const PAGE_TITLES: Record<string, string> = {
  '/': 'My reports',
  '/found': 'Found items',
  '/notifications': 'Messages',
  '/reports/new': 'Report a lost item',
  '/staff/queue': 'Candidates',
  '/staff/found': 'Found items',
  '/staff/intake': 'Log an item',
  '/staff/dashboard': 'Desk numbers',
  '/staff/demo': 'Demo data',
  '/staff/audit': 'Audit log',
};

function pageTitle(path: string): string {
  if (PAGE_TITLES[path]) return PAGE_TITLES[path];
  if (path.startsWith('/staff/case')) return 'Case';
  if (path.startsWith('/reports')) return 'My reports';
  return 'FoundIt';
}

function Shell({ me, path, children }: { me: Me; path: string; children: React.ReactNode }) {
  const nav = me.role === 'staff' ? STAFF_NAV : OWNER_NAV;
  const mainRef = useRef<HTMLElement>(null);

  // A hash route change does not move focus on its own. Send focus to the main
  // landmark and set the document title, so keyboard and screen reader users
  // know that the page changed.
  useEffect(() => {
    document.title = `${pageTitle(path)} — FoundIt`;
    mainRef.current?.focus({ preventScroll: true });
  }, [path]);
  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <aside className="sidebar">
        <Brand />
        <nav className="nav" aria-label="Main">
          {nav.map((item) => {
            const active = item.match(path);
            return (
              <a
                key={item.href}
                href={item.href}
                className={active ? 'nav-link active' : 'nav-link'}
                aria-current={active ? 'page' : undefined}
              >
                <Icon name={item.icon} />
                {item.label}
              </a>
            );
          })}
        </nav>
        <div className="sidebar-foot">
          <Who me={me} />
          <SignOutButton className="btn btn-secondary btn-sm btn-block">Sign out</SignOutButton>
          <p className="tiny muted" style={{ margin: 0 }}>
            {me.role === 'staff' ? 'Desk account' : 'Own reports only'}
          </p>
        </div>
      </aside>

      <main className="main" id="main" tabIndex={-1} ref={mainRef} aria-label={pageTitle(path)}>
        <div className="account-mobile">
          <Who me={me} />
          <SignOutButton className="btn btn-secondary btn-sm">Sign out</SignOutButton>
        </div>
        {children}
        <p className="tiny muted" style={{ marginTop: 28 }}>
          Sign-in is handled by your Freebuff account. {me.visionEnabled ? 'Photo auto-fill is on.' : 'Photo auto-fill is off: the server has no vision key.'}
        </p>
      </main>

      <nav className="bottom-bar" aria-label="Main">
        {nav.map((item) => {
          const active = item.match(path);
          return (
            <a
              key={item.href}
              href={item.href}
              className={active ? 'bottom-link active' : 'bottom-link'}
              aria-current={active ? 'page' : undefined}
            >
              <Icon name={item.icon} size={22} />
              <span className="bottom-label">{item.label}</span>
            </a>
          );
        })}
      </nav>
    </div>
  );
}

function SignInPage() {
  return (
    <div className="signin-page">
      <div className="signin-card">
        <Brand />
        <h1 style={{ marginTop: 18 }}>One desk. Every found item.</h1>
        <p className="muted">
          FoundIt is the lost-and-found desk for one campus. Staff log found items in under a minute. Owners file one
          report. The desk checks every claim in person.
        </p>
        <ul className="signin-points">
          <li>Owners file a report with details only they know.</li>
          <li>Desk staff log found items and see a ranked shortlist.</li>
          <li>Every handover writes a record. Nothing is decided by a score.</li>
        </ul>
        <SignInWithFreebuff className="btn btn-primary btn-lg btn-block">Sign in to FoundIt</SignInWithFreebuff>
        <p className="tiny muted" style={{ marginTop: 12, marginBottom: 0 }}>
          Sign in as an owner to file a report. Sign in with the desk account to run the desk.
        </p>
      </div>
    </div>
  );
}

function LoadingPage({ message }: { message: string }) {
  return (
    <div className="signin-page">
      <div className="signin-card">
        <Brand />
        <div style={{ marginTop: 18 }}>
          <Spinner label={message} />
        </div>
      </div>
    </div>
  );
}

function OwnerAway() {
  return (
    <Card title="This area is for desk staff">
      <p className="muted">
        Your account is an owner account. You can file lost reports and check the public found list. Desk pages need a
        staff account.
      </p>
      <Btn onClick={() => navigate('/')}>Go to my reports</Btn>
    </Card>
  );
}

function Root() {
  const { user, isLoading } = useFreebuffUser();
  const { parts, path } = useRoute();
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // Sign-out removes the user from the tree, so a stale `me` is never shown.
    if (!user) return;
    let alive = true;
    api<Me>('/api/me')
      .then((data) => {
        if (alive) setMe(data);
      })
      .catch((err: Error) => {
        if (alive) setError(err.message);
      });
    return () => {
      alive = false;
    };
  }, [user, attempt]);

  useEffect(() => {
    if (me?.role === 'staff' && !path.startsWith('/staff')) navigate('/staff/queue');
  }, [me, path]);

  if (isLoading) return <LoadingPage message="Checking your account" />;
  if (!user) return <SignInPage />;
  if (error) {
    return (
      <div className="signin-page">
        <div className="signin-card">
          <Brand />
          <div className="notice notice-warn" style={{ marginTop: 18 }}>
            {error}
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <Btn
              onClick={() => {
                setError('');
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </Btn>
            <SignOutButton className="btn btn-secondary">Sign out</SignOutButton>
          </div>
        </div>
      </div>
    );
  }
  if (!me) return <LoadingPage message="Opening the desk" />;

  return (
    <Shell me={me} path={path}>
      {me.role === 'staff' ? (
        <StaffApp me={me} parts={parts[0] === 'staff' ? parts.slice(1) : []} />
      ) : path.startsWith('/staff') ? (
        <OwnerAway />
      ) : (
        <OwnerApp me={me} parts={parts} />
      )}
    </Shell>
  );
}

export function FoundItApp() {
  return (
    <ToastProvider>
      <Root />
    </ToastProvider>
  );
}
