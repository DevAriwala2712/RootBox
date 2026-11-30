import { splitSearchHighlights } from '../api/search.js';
import { useEffect, useRef, useState } from 'react';
import { formatSize, formatTime } from '../api/model.js';

// Small original line drawings. No icon library.
export function Icon({ name, size = 18, ...props }) {
  const paths = {
    upload: <><path d="M12 16V4m-4 4 4-4 4 4M4 15v5h16v-5" /></>,
    files: <><path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6" /></>,
    dashboard: <><path d="M3 3v18h18M7 16v-5m5 5V7m5 9v-8" /></>,
    search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></>,
    chevron: <path d="m8 10 4 4 4-4" />,
    close: <path d="m6 6 12 12M6 18 18 6" />,
    play: <path d="m9 5 10 7-10 7z" />,
    pause: <><path d="M8 5v14M16 5v14" /></>,
    retry: <><path d="M4 10a8 8 0 1 1 1 9M4 4v6h6" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    help: <><circle cx="12" cy="12" r="9" /><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 5m0 3h.01" /></>,
    folder: <path d="M3 6h7l2 3h9v11H3z" />,
    external: <><path d="M14 4h6v6m0-6L10 14M10 4H4v16h16v-6" /></>,
    sort: <><path d="m8 9 4-4 4 4m-8 6 4 4 4-4" /></>,
    menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" {...props}>{paths[name] || paths.files}</svg>;
}
export function Logo() {
  return <svg width="27" height="30" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m5 10 11-6 11 6v13l-11 6-11-6zM5 10l11 6 11-6M16 16v13M11 7l11 6" /></svg>;
}
export function Status({ status }) {
  const labels = { uploading: 'Uploading', incomplete: 'Upload incomplete', queued: 'Queued', processing: 'Processing', done: 'Done', failed: 'Failed' };
  return <span className={`status status-${status}`}><span className="status-dot" />{labels[status] || status}</span>;
}
export function Tag({ children }) { return <span className="tag">{children}</span>; }
export function SearchHighlight({ text, query = '' }) {
  return splitSearchHighlights(text, query).map((part, index) =>
    index % 2 ? <mark className="search-match" key={index}>{part}</mark> : part);
}

export function FileName({ file, onOpen, query = '' }) {
  return <button className="file-name" onClick={() => onOpen(file.id)} title={`Inspect ${file.name}`}><span className="file-glyph"><Icon name="files" size={17} /></span><span><SearchHighlight text={file.name} query={query} /></span></button>;
}
export function Skeleton({ rows = 6 }) {
  return <div className="skeleton-list" role="status" aria-label="Loading workspace data"><span className="sr-only">Loading workspace data</span>{Array.from({ length: rows }, (_, i) => <div className="skeleton-row" key={i}><span className="skeleton wide" /><span className="skeleton medium" /><span className="skeleton short" /><span className="skeleton medium" /></div>)}</div>;
}
export function Pagination({ total, page, setPage, perPage = 10, noun = 'files' }) {
  const pages = Math.max(1, Math.ceil(total / perPage));
  return <div className="pagination"><span className="muted">{total ? `${(page - 1) * perPage + 1}–${Math.min(page * perPage, total)} of ${total.toLocaleString()} ${noun}` : `0 ${noun}`}</span><div className="pagination-controls"><button className="button button-small" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span className="mono page-count">{page} / {pages}</span><button className="button button-small" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button></div></div>;
}
export function Select({ label, value, onChange, children }) {
  return <label className="select-wrap"><span className="sr-only">{label}</span><select value={value} onChange={e => onChange(e.target.value)}>{children}</select><Icon name="chevron" size={14} /></label>;
}
export function EmptyState({ title, children }) {
  return <div className="empty-state"><Icon name="folder" size={27} /><h3>{title}</h3><p>{children}</p></div>;
}

export function FileDetails({ file: summary, onClose, onRetry, loadPreview, downloadFile, query = '' }) {
  const [details, setDetails] = useState(null);
  const [imageFailed, setImageFailed] = useState(false);
  const [download, setDownload] = useState(null);
  async function prepareDownload() {
    setDownload({ pending: true });
    try { setDownload({ url: await downloadFile(summary.id) }); }
    catch (failure) { setDownload({ error: failure.message }); }
  }
  const loaded = details?.id === summary.id ? details : null;
  const file = loaded?.data ? { ...summary, ...loaded.data, uploadedAt: loaded.data.uploadedAt || summary.uploadedAt } : summary;
  useEffect(() => {
    if (!loadPreview) return;
    let current = true;
    loadPreview(summary.id).then(
      data => { if (current) setDetails({ id: summary.id, data }); },
      () => { if (current) setDetails({ id: summary.id, failed: true }); },
    );
    return () => { current = false; };
  }, [summary.id, summary.status, loadPreview]);
  const dialog = useRef(null);
  const preview = useRef(null);
  useEffect(() => {
    const container = preview.current;
    const match = container?.querySelector('mark');
    if (!match || !query) return;
    const bounds = container.getBoundingClientRect();
    const top = match.getBoundingClientRect().top;
    if (top >= bounds.bottom) container.scrollTop += top - bounds.top - 15;
  }, [file.text, loaded, query]);
  useEffect(() => {
    const active = document.activeElement;
    const element = dialog.current;
    element.showModal();
    const close = () => onClose();
    element.addEventListener('cancel', close);
    return () => { element.removeEventListener('cancel', close); element.close(); active?.focus(); };
  }, [onClose]);
  return <dialog ref={dialog} className="file-dialog" onClick={event => { if (event.target === dialog.current) onClose(); }} aria-labelledby="detail-heading"><div className="dialog-heading"><span className="eyebrow">FILE DETAILS</span><button className="icon-button" aria-label="Close file details" onClick={onClose}><Icon name="close" /></button></div><h2 id="detail-heading"><SearchHighlight text={file.name} query={query} /></h2><Status status={file.status} /><dl className="detail-list"><div><dt>File type</dt><dd>{file.type}</dd></div><div><dt>Size</dt><dd className="mono">{formatSize(file.size)}</dd></div><div><dt>{(file.cloud && !file.verified) || ['uploading', 'incomplete'].includes(file.status) ? 'Session created' : 'Uploaded'}</dt><dd className="mono">{new Date(file.uploadedAt).toLocaleDateString('en-GB')} {formatTime(file.uploadedAt)}</dd></div><div><dt>Attempts</dt><dd className="mono">{file.attempts}</dd></div><div><dt>Source</dt><dd>{file.cloud ? 'Cloud upload' : file.demo ? 'Demo file' : 'Local upload'}</dd></div><div><dt>Tags</dt><dd>{file.tags.map(t => <Tag key={t}><SearchHighlight text={t} query={query} /></Tag>)}</dd></div></dl>{file.hasPreview && <section aria-label="Image preview">
    {!loaded ? <p className="caption" role="status">Loading thumbnail…</p>
      : loaded.failed || imageFailed ? <p className="caption" role="status">Thumbnail unavailable.</p>
      : <img src={file.previewUrl} alt={`Thumbnail of ${file.name}`} referrerPolicy="no-referrer"
          style={{ display: 'block', maxWidth: '100%', marginBottom: 16 }}
          onError={() => setImageFailed(true)} />}
    {file.metadata?.width && <p className="caption">{file.metadata.width} × {file.metadata.height} pixels</p>}
  </section>}
  {file.duplicate && <p className="caption">Identical content already exists in your account.</p>}{file.note && <p className="caption">{file.note}</p>}<h3 className="section-label">Text preview</h3><div className="text-preview" ref={preview}>{loadPreview && !loaded ? 'Loading file details…' : loaded?.failed ? 'File details could not be loaded.' : file.status !== 'done' ? 'Text preview is available after processing.' : file.text ? <SearchHighlight text={file.text} query={query} /> : 'No text preview is available for this file. File name, type, and tags remain searchable.'}</div>{file.error && <p className="error-message">{file.error}</p>}{download?.error && <p role="alert" className="error-message">{download.error}</p>}<div className="dialog-actions">{downloadFile && file.status === 'done' && (download?.url
    ? <a className="button" href={download.url} referrerPolicy="no-referrer">Save original</a>
    : <button className="button" disabled={download?.pending} onClick={prepareDownload}>Get original</button>)}{file.status === 'failed' && onRetry && <button className="button button-primary" onClick={() => onRetry(file.id)}>Retry file</button>}<button className="button" onClick={onClose}>Close</button></div></dialog>;
}
