import { useMemo, useState } from 'react';
import { Database, ListFilter, Search } from 'lucide-react';
import { SectionHeading, StatusMark, formatBytes, formatTime } from '@/components/rootbox-shell';
import { useRootbox } from '@/lib/rootbox-store';

export default function ResultsPage() {
  const { files, isReady } = useRootbox();
  const [search, setSearch] = useState('');
  const [tag, setTag] = useState('all');
  const [type, setType] = useState('all');
  const doneFiles = files.filter((file) => file.status === 'done');
  const tags = useMemo(() => Array.from(new Set(doneFiles.flatMap((file) => file.tags))).sort(), [doneFiles]);
  const types = useMemo(() => Array.from(new Set(doneFiles.map((file) => file.extension))).sort(), [doneFiles]);
  const filtered = doneFiles.filter((file) => {
    const needle = search.toLowerCase().trim();
    const matchesSearch = !needle || `${file.name} ${file.tags.join(' ')}`.toLowerCase().includes(needle);
    return matchesSearch && (tag === 'all' || file.tags.includes(tag)) && (type === 'all' || file.extension === type);
  });
  return (
    <div className="reveal">
      <SectionHeading eyebrow="02 / Results" title="Processed files" detail={`${doneFiles.length} files indexed and available for search.`} />
      <section className="console-card mb-6 overflow-hidden rounded-[18px] border border-border bg-card" aria-label="Results filters">
        <div className="flex flex-col gap-3 p-3 md:flex-row">
          <label className="flex min-w-0 flex-1 items-center gap-2 border border-input bg-background px-3 py-2">
            <Search className="h-4 w-4 text-primary" strokeWidth={1.8} aria-hidden="true" />
            <span className="sr-only">Search processed files</span>
            <input value={search} onChange={(event) => setSearch(event.target.value)} type="search" placeholder="Search filenames and tags" className="min-w-0 flex-1 bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground" data-testid="input-search-results" />
            <span className="hidden font-mono-data text-[10px] text-muted-foreground sm:inline">⌘ K</span>
          </label>
          <label className="flex items-center gap-2 border border-input bg-background px-3 py-2 text-[11px]">
            <ListFilter className="h-3.5 w-3.5 text-accent" strokeWidth={1.8} aria-hidden="true" /><span className="uppercase tracking-[.1em] text-muted-foreground">Tag</span>
            <span className="sr-only">Filter by tag</span>
            <select value={tag} onChange={(event) => setTag(event.target.value)} className="bg-transparent text-[12px]" data-testid="select-filter-tag"><option value="all">All tags</option>{tags.map((item) => <option key={item} value={item}>{item}</option>)}</select>
          </label>
          <label className="flex items-center gap-2 border border-input bg-background px-3 py-2 text-[11px]">
            <Database className="h-3.5 w-3.5 text-accent" strokeWidth={1.8} aria-hidden="true" /><span className="uppercase tracking-[.1em] text-muted-foreground">Type</span>
            <span className="sr-only">Filter by type</span>
            <select value={type} onChange={(event) => setType(event.target.value)} className="bg-transparent text-[12px]" data-testid="select-filter-type"><option value="all">All types</option>{types.map((item) => <option key={item} value={item}>{item}</option>)}</select>
          </label>
        </div>
        <div className="border-t border-border px-3 py-2 font-mono-data text-[10px] text-muted-foreground">{filtered.length} matching records</div>
      </section>
      <section className="console-card overflow-hidden rounded-[18px] border border-border bg-card" aria-label="Processed file results">
        {!isReady && <div className="space-y-3 px-4 py-5" aria-label="Loading processed files" data-testid="skeleton-results">{[1, 2, 3, 4].map((item) => <div key={item} className="skeleton h-10 w-full" />)}</div>}
        {isReady && <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-left">
            <thead><tr className="border-b border-border text-[10px] uppercase tracking-[.14em] text-muted-foreground"><th className="px-4 py-3 font-semibold">File name</th><th className="px-3 py-3 font-semibold">Type</th><th className="px-3 py-3 font-semibold">Tags</th><th className="px-3 py-3 font-semibold">Size</th><th className="px-3 py-3 font-semibold">Uploaded</th><th className="px-4 py-3 text-right font-semibold">State</th></tr></thead>
            <tbody>
              {filtered.map((file) => <tr key={file.id} className="border-b border-border last:border-0 hover:bg-muted" data-testid={`row-result-${file.id}`}><td className="px-4 py-3 text-[13px] font-medium">{file.name}</td><td className="px-3 py-3 font-mono-data text-[11px] text-primary">{file.extension}</td><td className="px-3 py-3"><div className="flex flex-wrap gap-1">{file.tags.map((item) => <span key={item} className="border border-border px-1.5 py-0.5 font-mono-data text-[10px] text-muted-foreground">{item}</span>)}</div></td><td className="px-3 py-3 font-mono-data text-[11px] text-muted-foreground">{formatBytes(file.size)}</td><td className="px-3 py-3 font-mono-data text-[11px] text-muted-foreground">{formatTime(file.uploadedAt)}</td><td className="px-4 py-3 text-right"><StatusMark status={file.status} /></td></tr>)}
            </tbody>
          </table>
        </div>}
        {isReady && !filtered.length && <div className="px-5 py-14 text-center text-[12px] text-muted-foreground" data-testid="empty-results">No indexed files match these filters.</div>}
      </section>
    </div>
  );
}