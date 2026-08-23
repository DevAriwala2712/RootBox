import { useMemo } from 'react';
import { Activity, Clock3, Cpu, Gauge, Radio } from 'lucide-react';
import { SectionHeading } from '@/components/rootbox-shell';
import { useRootbox } from '@/lib/rootbox-store';

function QueueChart({ values }: { values: number[] }) {
  const width = 720;
  const height = 170;
  const max = Math.max(4, ...values);
  const points = values.map((value, index) => `${(index / Math.max(1, values.length - 1)) * width},${height - 18 - (value / max) * (height - 38)}`).join(' ');
  return <div className="overflow-hidden border border-border bg-card p-4"><div className="mb-3 flex items-center justify-between"><div className="text-[12px] font-semibold">Queue depth over time</div><div className="font-mono-data text-[10px] text-muted-foreground">last {values.length} min</div></div><svg viewBox={`0 0 ${width} ${height}`} className="h-[190px] w-full" role="img" aria-label="Queue depth line chart"><line x1="0" y1="30" x2={width} y2="30" stroke="hsl(var(--border))" strokeWidth="1" /><line x1="0" y1="75" x2={width} y2="75" stroke="hsl(var(--border))" strokeWidth="1" /><line x1="0" y1="120" x2={width} y2="120" stroke="hsl(var(--border))" strokeWidth="1" /><polyline points={points} fill="none" stroke="hsl(var(--primary))" strokeWidth="1.5" vectorEffect="non-scaling-stroke" /><text x="0" y="164" fill="hsl(var(--muted-foreground))" fontSize="10">-24m</text><text x={width / 2 - 12} y="164" fill="hsl(var(--muted-foreground))" fontSize="10">-12m</text><text x={width - 26} y="164" fill="hsl(var(--muted-foreground))" fontSize="10">now</text></svg></div>;
}

export default function PipelinePage() {
  const { metrics, isReady } = useRootbox();
  const cards = useMemo(() => [
    { label: 'Queue depth', value: metrics.queueDepth.toString().padStart(2, '0'), unit: 'files', note: metrics.queueDepth ? 'Work waiting' : 'Queue clear' },
    { label: 'Active workers', value: metrics.activeWorkers.toString().padStart(2, '0'), unit: 'of 03', note: 'Concurrent processors' },
    { label: 'Throughput', value: metrics.throughput.toFixed(1), unit: 'files / min', note: 'Rolling estimate' },
    { label: 'Average wait', value: metrics.averageWaitTime.toString().padStart(2, '0'), unit: 'seconds', note: 'Completed files' },
  ], [metrics]);
  return (
    <div className="reveal">
      <SectionHeading eyebrow="03 / Pipeline" title="Live pipeline" detail="A small operational readout of the current ingestion workers. Values refresh every second." />
      {!isReady ? <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="Loading pipeline metrics" data-testid="skeleton-pipeline-metrics">{[1, 2, 3, 4].map((item) => <div key={item} className="skeleton h-28 rounded-[18px]" />)}</div> : <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        {cards.map((card, index) => { const MetricIcon = [Activity, Cpu, Gauge, Clock3][index]; return <div key={card.label} className="console-card rounded-[18px] border border-border bg-card px-4 py-4" data-testid={`metric-${card.label.toLowerCase().replaceAll(' ', '-')}`}><div className="flex items-center justify-between text-[10px] uppercase tracking-[.14em] text-muted-foreground"><span>{card.label}</span><MetricIcon className="h-4 w-4 text-primary" strokeWidth={1.7} /></div><div className="mt-3 flex items-baseline gap-2"><span className="font-mono-data text-[27px] tracking-[-.04em]">{card.value}</span><span className="font-mono-data text-[10px] text-primary">{card.unit}</span></div><div className="mt-1 text-[11px] text-muted-foreground">{card.note}</div></div>; })}
      </div>}
      <div className="grid gap-6 lg:grid-cols-[1.4fr_.6fr]">
        <div className="console-card overflow-hidden rounded-[18px]"><QueueChart values={metrics.queueHistory} /></div>
        <section className="console-card rounded-[18px] border border-border bg-card p-4"><div className="mb-4 flex items-center gap-2 text-[12px] font-semibold"><Radio className="h-4 w-4 text-accent" strokeWidth={1.7} /> Worker allocation</div><div className="space-y-4">{['Parser', 'Classifier', 'Indexer'].map((worker, index) => { const active = index < metrics.activeWorkers; return <div key={worker} className="border-b border-border pb-3 last:border-0 last:pb-0"><div className="flex items-center justify-between text-[12px]"><span>{worker}</span><span className="inline-flex items-center gap-2 font-mono-data text-[10px] text-muted-foreground"><span className={`h-1.5 w-1.5 rounded-[2px] ${active ? 'bg-primary' : 'border border-muted-foreground'}`} />{active ? 'active' : 'standby'}</span></div><div className="mt-2 h-1 bg-muted"><div className="h-1 bg-primary transition-all" style={{ width: active ? `${Math.max(24, 78 - index * 17)}%` : '0%' }} /></div></div>; })}</div><div className="mt-7 border-t border-border pt-3 font-mono-data text-[10px] leading-5 text-muted-foreground">Poll interval <span className="text-foreground">1000 ms</span><br />Worker ceiling <span className="text-foreground">03 concurrent</span></div></section>
      </div>
      <section className="console-card mt-6 rounded-[18px] border border-border bg-card px-4 py-4"><div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center"><div><div className="flex items-center gap-2 text-[12px] font-semibold"><Activity className="h-4 w-4 text-primary" strokeWidth={1.7} /> Pipeline state</div><div className="mt-1 text-[11px] text-muted-foreground">Local simulator connected. AWS adapter can replace this source without changing the console.</div></div><div className="inline-flex items-center gap-2 font-mono-data text-[10px] text-primary" data-testid="status-pipeline-live"><span className="h-1.5 w-1.5 rounded-[2px] bg-primary" />RUNNING / LOCAL</div></div></section>
    </div>
  );
}