import { useEffect, useState, type ReactNode } from 'react';
import { Archive, FileSearch, Gauge, LockKeyhole, Moon, Sun, UploadCloud } from 'lucide-react';
import { Link, useLocation } from 'wouter';

const navItems = [
  { href: '/', label: 'Ingest', key: 'ingest', icon: UploadCloud },
  { href: '/results', label: 'Results', key: 'results', icon: FileSearch },
  { href: '/pipeline', label: 'Pipeline', key: 'pipeline', icon: Gauge },
];

export function RootboxShell({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const [isDark, setIsDark] = useState(() => {
    if (typeof window === 'undefined') return false;
    const saved = window.localStorage.getItem('rootbox-theme');
    return saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  });
  const active = location === '/' ? 'ingest' : location.slice(1);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    window.localStorage.setItem('rootbox-theme', isDark ? 'dark' : 'light');
  }, [isDark]);

  return (
    <div className="app-backdrop min-h-[100dvh] text-foreground">
      <header className="glass-shell sticky top-0 z-10 flex min-h-14 items-center justify-between border-b border-border px-5 md:px-8">
        <Link href="/" className="flex items-center gap-3 text-foreground no-underline" data-testid="link-brand">
          <span className="accent-glow flex h-7 w-7 items-center justify-center rounded-[9px] border border-primary bg-white text-[10px] font-semibold tracking-[-.08em] text-primary" aria-hidden="true">RB</span>
          <span className="text-[15px] font-semibold tracking-[.13em]">ROOTBOX</span>
          <span className="hidden border-l border-border pl-3 text-[11px] uppercase tracking-[.14em] text-muted-foreground sm:block">Ingestion console</span>
        </Link>
        <div className="flex items-center gap-4 text-[11px] uppercase tracking-[.11em] text-muted-foreground">
          <span className="hidden sm:inline">Workspace / operations</span>
          <button
            type="button"
            onClick={() => setIsDark((current) => !current)}
            className="inline-flex items-center gap-2 rounded-full border border-border bg-background/70 px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-[.1em] text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-pressed={isDark}
            data-testid="button-theme-toggle"
          >
            {isDark ? <Sun className="h-3.5 w-3.5" strokeWidth={1.8} /> : <Moon className="h-3.5 w-3.5" strokeWidth={1.8} />}
            <span className="hidden md:inline">{isDark ? 'Light' : 'Dark'}</span>
          </button>
          <span className="inline-flex items-center gap-2" data-testid="status-system">
            <span className="h-1.5 w-1.5 rounded-[2px] bg-primary" aria-hidden="true" />
            Live
          </span>
        </div>
      </header>
      <div className="mx-auto flex max-w-[1440px] flex-col md:flex-row">
        <aside className="glass-shell w-full shrink-0 border-b border-border px-5 py-4 md:min-h-[calc(100dvh-56px)] md:w-56 md:border-b-0 md:border-r md:px-4 md:py-7">
          <div className="mb-3 px-2 text-[10px] font-semibold uppercase tracking-[.18em] text-muted-foreground">Workspace</div>
          <nav aria-label="Primary navigation" className="flex gap-1 md:flex-col">
            {navItems.map((item) => (
              <Link
                key={item.key}
                href={item.href}
                className={`group flex items-center gap-3 rounded-[3px] px-2.5 py-2 text-[13px] no-underline transition-colors ${active === item.key ? 'bg-secondary font-semibold text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}
                data-testid={`link-nav-${item.key}`}
              >
                <item.icon className={`h-4 w-4 ${active === item.key ? 'text-primary' : 'text-muted-foreground'}`} strokeWidth={1.7} aria-hidden="true" />
                {item.label}
                {item.key === 'ingest' && <span className="ml-auto hidden font-mono-data text-[10px] text-muted-foreground md:block">01</span>}
                {item.key === 'results' && <span className="ml-auto hidden font-mono-data text-[10px] text-muted-foreground md:block">02</span>}
                {item.key === 'pipeline' && <span className="ml-auto hidden font-mono-data text-[10px] text-muted-foreground md:block">03</span>}
              </Link>
            ))}
          </nav>
          <div className="mt-4 flex gap-4 border-t border-border pt-4 md:hidden">
            <Link href="/terms" className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground no-underline" data-testid="link-terms-mobile"><Archive className="h-3.5 w-3.5" strokeWidth={1.7} /> Terms</Link>
            <Link href="/privacy" className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground no-underline" data-testid="link-privacy-mobile"><LockKeyhole className="h-3.5 w-3.5" strokeWidth={1.7} /> Privacy</Link>
          </div>
          <div className="mt-auto hidden border-t border-border pt-5 md:block">
            <div className="mb-3 px-2 text-[10px] font-semibold uppercase tracking-[.18em] text-muted-foreground">Reference</div>
            <Link href="/terms" className="flex items-center gap-2 px-2 py-1.5 text-[12px] text-muted-foreground no-underline hover:text-foreground" data-testid="link-terms"><Archive className="h-3.5 w-3.5" strokeWidth={1.7} /> Terms of service</Link>
            <Link href="/privacy" className="flex items-center gap-2 px-2 py-1.5 text-[12px] text-muted-foreground no-underline hover:text-foreground" data-testid="link-privacy"><LockKeyhole className="h-3.5 w-3.5" strokeWidth={1.7} /> Privacy policy</Link>
            <div className="mt-8 px-2 font-mono-data text-[10px] leading-5 text-muted-foreground">Region<br /><span className="text-foreground">us-east-1</span></div>
          </div>
        </aside>
        <main className="min-w-0 flex-1 px-5 py-7 md:px-9 md:py-8">{children}</main>
      </div>
    </div>
  );
}

export function SectionHeading({ eyebrow, title, detail }: { eyebrow: string; title: string; detail?: string }) {
  return (
    <div className="mb-8 flex flex-col justify-between gap-4 border-b border-border pb-5 sm:flex-row sm:items-end">
      <div>
        <div className="mb-2 text-[10px] font-semibold uppercase tracking-[.18em] text-primary">{eyebrow}</div>
        <h1 className="m-0 text-[26px] font-semibold tracking-[-.025em] md:text-[31px]">{title}</h1>
      </div>
      {detail && <p className="m-0 max-w-xs text-left text-[12px] leading-5 text-muted-foreground sm:text-right">{detail}</p>}
    </div>
  );
}

export function StatusMark({ status }: { status: string }) {
  const label = status.charAt(0).toUpperCase() + status.slice(1);
  return <span className="inline-flex items-center gap-2 text-[12px]"><span className={`h-1.5 w-1.5 rounded-[2px] ${status === 'done' ? 'bg-primary' : status === 'failed' ? 'bg-destructive' : status === 'processing' ? 'bg-foreground' : 'border border-muted-foreground'}`} aria-hidden="true" />{label}</span>;
}

export const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
};

export const formatTime = (date: string) => new Intl.DateTimeFormat('en', { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(date));