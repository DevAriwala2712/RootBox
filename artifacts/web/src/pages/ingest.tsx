import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { ArrowRight, Sparkles, UploadCloud } from 'lucide-react';
import { SectionHeading, StatusMark, formatBytes, formatTime } from '@/components/rootbox-shell';
import { useRootbox } from '@/lib/rootbox-store';

export default function IngestPage() {
  const { files, addFiles, retryFile, removeFile, clearCompleted, isReady } = useRootbox();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState('');
  const activeFiles = files.filter((file) => file.status !== 'done');
  const doneCount = files.filter((file) => file.status === 'done').length;
  const processingCount = files.filter((file) => file.status === 'processing').length;
  const overall = files.length ? Math.round((doneCount / files.length) * 100) : 0;

  const acceptFiles = (incoming: File[]) => {
    if (!incoming.length) return;
    addFiles(incoming);
    setNotice(`${incoming.length} file${incoming.length === 1 ? '' : 's'} added to the queue`);
  };
  const onInput = (event: ChangeEvent<HTMLInputElement>) => acceptFiles(Array.from(event.target.files || []));
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    acceptFiles(Array.from(event.dataTransfer.files));
  };

  return (
    <div className="reveal">
      <SectionHeading eyebrow="01 / Ingest" title="Upload workspace" detail="Drop a batch here. Rootbox extracts the signal, applies tags, and makes each file searchable." />
      <section
        className={`console-card mb-8 rounded-[22px] border border-dashed px-5 py-10 text-center transition-colors sm:px-10 ${dragging ? 'border-primary bg-secondary' : 'border-input bg-card'}`}
        onDragEnter={(event) => { event.preventDefault(); setDragging(true); }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        aria-label="File upload drop zone"
        data-testid="dropzone-upload"
      >
        <input ref={inputRef} type="file" multiple className="sr-only" onChange={onInput} data-testid="input-file-picker" />
        <div className="accent-glow mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-[14px] border border-primary bg-card text-primary" aria-hidden="true"><UploadCloud className="h-5 w-5" strokeWidth={1.6} /></div>
        <h2 className="m-0 text-[15px] font-semibold">{dragging ? 'Release to add files' : 'Drop files to begin'}</h2>
        <p className="mx-auto mt-2 max-w-sm text-[12px] leading-5 text-muted-foreground">Multiple files supported. Processing starts automatically and runs across three workers.</p>
        <button type="button" onClick={() => inputRef.current?.click()} className="mt-5 inline-flex items-center gap-2 rounded-[12px] border border-foreground bg-foreground px-4 py-2.5 text-[12px] font-semibold text-background shadow-md transition-transform hover:-translate-y-0.5 hover:border-primary hover:bg-primary" data-testid="button-choose-files">Choose files <ArrowRight className="animated-arrow h-4 w-4" strokeWidth={1.8} /></button>
        <div className="mt-4 font-mono-data text-[10px] uppercase tracking-[.1em] text-muted-foreground">PDF · CSV · DOCX · JPG · PNG · ZIP · JSON</div>
      </section>
      {notice && <div className="mb-5 border border-primary bg-secondary px-3 py-2 text-[12px]" role="status" data-testid="status-upload-notice">{notice}</div>}
      <section className="console-card overflow-hidden rounded-[18px] border border-border bg-card" aria-label="Ingest queue">
        <div className="flex flex-col justify-between gap-4 border-b border-border px-4 py-4 sm:flex-row sm:items-center">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[.17em] text-muted-foreground">Current batch</div>
            <div className="mt-1 text-[14px] font-semibold"><span className="font-mono-data">{files.length.toString().padStart(2, '0')}</span> files <span className="font-normal text-muted-foreground">/ {processingCount} active</span></div>
          </div>
          <div className="flex items-center gap-4">
            <div className="w-32">
              <div className="mb-1 flex justify-between font-mono-data text-[10px] text-muted-foreground"><span>Progress</span><span>{overall}%</span></div>
              <div className="h-1 bg-muted"><div className="h-1 bg-primary transition-all" style={{ width: `${overall}%` }} /></div>
            </div>
            <button type="button" onClick={clearCompleted} disabled={!doneCount} className="text-[11px] text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40" data-testid="button-clear-completed">Clear done</button>
          </div>
        </div>
        {!isReady ? (
          <div className="space-y-3 px-4 py-5" aria-label="Loading ingest queue" data-testid="skeleton-ingest-queue">{[1, 2, 3].map((item) => <div key={item} className="skeleton h-11 w-full" />)}</div>
        ) : files.length === 0 ? (
          <div className="px-5 py-14 text-center text-[12px] text-muted-foreground" data-testid="empty-ingest-queue">No files in this batch. Use the drop zone above.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] border-collapse text-left">
              <thead><tr className="border-b border-border text-[10px] uppercase tracking-[.14em] text-muted-foreground"><th className="px-4 py-3 font-semibold">File</th><th className="px-3 py-3 font-semibold">Status</th><th className="px-3 py-3 font-semibold">Progress</th><th className="px-3 py-3 font-semibold">Size</th><th className="px-3 py-3 font-semibold">Added</th><th className="px-4 py-3 font-semibold text-right">Action</th></tr></thead>
              <tbody>
                {files.map((file) => (
                  <tr key={file.id} className="border-b border-border last:border-0 hover:bg-muted" data-testid={`row-ingest-${file.id}`}>
                    <td className="px-4 py-3"><div className="flex items-center gap-3"><span className="flex h-7 w-7 shrink-0 items-center justify-center border border-border font-mono-data text-[9px] text-primary">{file.extension.slice(0, 3)}</span><div className="min-w-0"><div className="max-w-[260px] truncate text-[13px] font-medium">{file.name}</div><div className="font-mono-data text-[10px] text-muted-foreground">{file.tags.join(' · ') || 'unclassified'}</div></div></div></td>
                    <td className="px-3 py-3"><StatusMark status={file.status} />{file.status === 'failed' && <div className="mt-1 text-[10px] text-destructive">Review required</div>}</td>
                    <td className="px-3 py-3"><div className="flex min-w-[130px] items-center gap-2"><div className="h-1 w-20 bg-muted"><div className={`h-1 ${file.status === 'failed' ? 'bg-destructive' : 'bg-primary'} transition-all`} style={{ width: `${file.progress}%` }} /></div><span className="font-mono-data text-[10px] text-muted-foreground">{file.progress}%</span></div></td>
                    <td className="px-3 py-3 font-mono-data text-[11px] text-muted-foreground">{formatBytes(file.size)}</td>
                    <td className="px-3 py-3 font-mono-data text-[11px] text-muted-foreground">{formatTime(file.uploadedAt)}</td>
                    <td className="px-4 py-3 text-right">{file.status === 'failed' ? <button type="button" onClick={() => retryFile(file.id)} className="text-[11px] font-semibold text-primary underline underline-offset-4" data-testid={`button-retry-${file.id}`}>Retry</button> : file.status !== 'done' ? <span className="font-mono-data text-[10px] text-muted-foreground">{file.waitTime}s wait</span> : <button type="button" onClick={() => removeFile(file.id)} className="text-[11px] text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground" data-testid={`button-remove-${file.id}`}>Remove</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-[11px] text-muted-foreground"><span><span className="font-mono-data text-foreground">{activeFiles.length}</span> in queue</span><span><span className="font-mono-data text-foreground">{doneCount}</span> complete</span><span className="inline-flex items-center gap-1.5"><Sparkles className="h-3.5 w-3.5 text-accent" strokeWidth={1.7} /> Auto-tagging enabled</span></div>
    </div>
  );
}