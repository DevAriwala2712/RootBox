import { type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';

const navItems = [
  { href: '/', label: 'Ingest', key: 'ingest' },
  { href: '/results', label: 'Results', key: 'results' },
  { href: '/pipeline', label: 'Pipeline', key: 'pipeline' },
];

export function RootboxShell({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const active = location === '/' ? 'ingest' : location.slice(1);
  return (
    <div className="min-h-[100dvh] bg-background text-foreground">
      <header className="flex min-h-14 items-center justify-between border-b border-border px-5 md:px-8">
        <Link href="/" className="flex items-center gap-3 text-foreground no-underline" data-testid="link-brand">
          <span className="flex h-6 w-6 items-center justify-center border border-primary text-[10px] font-semibold tracking-[-.08em] text-primary" aria-hidden="true">RB</span>
          <span className="text-[15px] font-semibold tracking-[.13em]">ROOTBOX</span>
          <span className="hidden border-l border-border pl-3 text-[11px] uppercase tracking-[.14em] text-muted-foreground sm:block">Ingestion console</span>
        </Link>
        <div className="flex items-center gap-4 text-[11px] uppercase tracking-[.11em] text-muted-foreground">
          <span className="hidden sm:inline">Workspace / operations</span>
          <span className="inline-flex items-center gap-2" data-testid="status-system">
            <span className="h-1.5 w-1.5 rounded-[2px] bg-primary" aria-hidden="true" />
            Live
          </span>
        </div>
      </header>
      <div className="mx-auto flex max-w-[1440px] flex-col md:flex-row">
        <aside className="w-full shrink-0 border-b border-border px-5 py-4 md:min-h-[calc(100dvh-56px)] md:w-56 md:border-b-0 md:border-r md:px-4 md:py-7">
          <div className="mb-3 px-2 text-[10px] font-semibold uppercase tracking-[.18em] text-muted-foreground">Workspace</div>
          <nav aria-label="Primary navigation" className="flex gap-1 md:flex-col">
            {navItems.map((item) => (
              <Link
                key={item.key}
                href={item.href}
                className={`group flex items-center gap-3 rounded-[3px] px-2.5 py-2 text-[13px] no-underline transition-colors ${active === item.key ? 'bg-secondary font-semibold text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}
                data-testid={`link-nav-${item.key}`}
              >
                <span className={`h-1.5 w-1.5 rounded-[2px] border ${active === item.key ? 'border-primary bg-primary' : 'border-muted-foreground'}`} aria-hidden="true" />
                {item.label}
                {item.key === 'ingest' && <span className="ml-auto hidden font-mono-data text-[10px] text-muted-foreground md:block">01</span>}
                {item.key === 'results' && <span className="ml-auto hidden font-mono-data text-[10px] text-muted-foreground md:block">02</span>}
                {item.key === 'pipeline' && <span className="ml-auto hidden font-mono-data text-[10px] text-muted-foreground md:block">03</span>}
              </Link>
            ))}
          </nav>
          <div className="mt-auto hidden border-t border-border pt-5 md:block">
            <div className="mb-3 px-2 text-[10px] font-semibold uppercase tracking-[.18em] text-muted-foreground">Reference</div>
            <Link href="/terms" className="block px-2 py-1.5 text-[12px] text-muted-foreground no-underline hover:text-foreground" data-testid="link-terms">Terms of service</Link>
            <Link href="/privacy" className="block px-2 py-1.5 text-[12px] text-muted-foreground no-underline hover:text-foreground" data-testid="link-privacy">Privacy policy</Link>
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