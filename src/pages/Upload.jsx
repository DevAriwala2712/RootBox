import { useRef, useState } from 'react';
import { api } from '../api/index.js';
import { formatSize, formatTime } from '../api/model.js';
import Chart from '../components/Chart.jsx';
import { EmptyState, FileName, Icon, Pagination, Skeleton, Status } from '../components/ui.jsx';

function PipelineSummary({ snapshot }) {
  const { metrics, history, events } = snapshot;
  return <aside className="pipeline-aside" aria-label="Pipeline summary"><div className="aside-heading"><h2>Pipeline</h2><span className="live-label"><span className="status-dot" />{snapshot.paused ? 'Paused' : 'Live'}</span></div><div className="aside-metric"><span className="muted">Queue depth</span><strong className="mono">{metrics.queueDepth}</strong></div><Chart data={history} compact /><div className="chart-caption"><span>Last 5 minutes</span><span>files</span></div><div className="aside-section"><div className="aside-heading"><h3>Worker pool</h3><span className="mono muted">{metrics.processing}/{metrics.workerCount}</span></div><div className="worker-slots">{Array.from({ length: 8 }, (_, i) => <span key={i} className={`worker-slot ${i < metrics.processing ? 'busy' : i < metrics.workerCount ? 'idle' : ''}`} title={`Worker ${i + 1}: ${i < metrics.processing ? 'processing' : i < metrics.workerCount ? 'idle' : 'offline'}`} />)}</div><p className="caption">{metrics.workerCount} provisioned · {metrics.processing} busy</p><dl className="aside-stats"><div><dt>Throughput</dt><dd><span className="mono">{metrics.throughput}</span> <span className="muted">files/min</span></dd></div><div><dt>Avg. wait</dt><dd className="mono">{metrics.averageWait.toFixed(1)} s</dd></div></dl><a href="#/dashboard" className="text-link">Open dashboard <Icon name="external" size={13} /></a></div><div className="aside-section"><h3>Recent activity</h3><div className="mini-events">{events.slice(0, 3).map(event => <div key={event.id}><time className="mono muted">{formatTime(event.time)}</time><p>{event.message}</p></div>)}</div></div><p className="aside-note"><Icon name="help" size={15} /><span>Demo files and uploads stay in this browser session.</span></p></aside>;
}

export default function Upload({ snapshot, loading, onOpen, notify, onBurst, busy }) {
  const accepting = useRef(false);
  const cloud = api.isCloud;
  const input = useRef(null); const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false); const [uploading, setUploading] = useState(false);
  const [filter, setFilter] = useState('all'); const [page, setPage] = useState(1);
  const files = snapshot.files;
  const counts = { all: files.length, active: files.filter(f => f.status === 'queued' || f.status === 'processing').length, done: files.filter(f => f.status === 'done').length, failed: files.filter(f => f.status === 'failed').length };
  const filtered = files.filter(f => filter === 'all' || (filter === 'active' ? ['queued', 'processing'].includes(f.status) : f.status === filter));
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / 10)));
  const verified = files.filter(file => file.verified).length;
  const settled = counts.done + counts.failed; const progress = files.length ? Math.round((cloud ? verified : settled) / files.length * 100) : 0;
  async function accept(incoming) {
    if (!incoming.length || accepting.current) return;
    accepting.current = true;
    setUploading(true);
    try {
      const result = await api.upload([...incoming]);
      if (result.rejected.length) notify(`${result.added.length} accepted. ${result.rejected.slice(0, 3).join(' ')}${result.rejected.length > 3 ? ` ${result.rejected.length - 3} more rejected.` : ''}`, 'error');
      else notify(`${result.added.length} ${result.added.length === 1 ? 'file' : 'files'} ${cloud ? 'stored successfully.' : 'added to the queue.'}`);
      setFilter('all'); setPage(1);
    } catch (error) { notify(cloud ? error.message : 'Files could not be added. Please try again.', 'error'); }
    finally { accepting.current = false; setUploading(false); if (input.current) input.current.value = ''; }
  }
  async function verifyUpload(id) {
    try {
      await api.verifyUpload(id);
      notify('Stored upload verified.');
    } catch (error) {
      notify(error.message, 'error');
    }
  }
  async function retry(id) {
    try { await api.retry(id); notify('Retry requested.'); }
    catch (error) { notify(error.message, 'error'); }
  }
  return <><div className="page-heading"><div><div className="eyebrow">INGESTION</div><h1>Upload files</h1><p>{cloud ? 'Upload files and verify that they were stored.' : 'Add files to the pipeline. Classification runs automatically.'}</p></div>{!cloud && <button className="button button-primary" disabled={busy || loading} onClick={onBurst}><Icon name="play" size={15} />{busy ? 'Adding files…' : 'Run 300-file burst'}</button>}</div><div className={cloud ? undefined : "workspace-columns"}><section className="upload-main" aria-label="File uploads"><div className={`drop-zone ${dragging ? 'is-dragging' : ''} ${uploading ? 'is-uploading' : ''}`} onDragEnter={e => { e.preventDefault(); dragDepth.current++; setDragging(true); }} onDragOver={e => e.preventDefault()} onDragLeave={e => { e.preventDefault(); if (--dragDepth.current <= 0) { dragDepth.current = 0; setDragging(false); } }} onDrop={e => { e.preventDefault(); dragDepth.current = 0; setDragging(false); accept(e.dataTransfer.files); }}><div className="upload-symbol"><Icon name="upload" size={25} /></div><h2>{uploading ? (cloud ? 'Uploading files…' : 'Adding files to the queue…') : dragging ? 'Release to add files' : 'Drop files here to get started'}</h2><p>or <button className="inline-button" disabled={uploading} onClick={() => input.current.click()}>browse files</button> from your computer</p><span className="caption">Any file type · Multiple files · Up to 100 MB per file</span><input ref={input} type="file" multiple className="sr-only" tabIndex={-1} aria-label="Choose files to upload" onChange={e => accept(e.target.files)} /></div><div className="batch-overview"><div className="batch-heading"><h2>{cloud ? 'Upload progress' : 'Session progress'}</h2><span className="mono">{progress}%</span></div><progress className="overall-progress" max="100" value={progress} aria-label={cloud ? 'Files verified in storage' : 'Session files completed'} /><div className="batch-meta"><span><span className="mono">{cloud ? verified : counts.done}</span> {cloud ? 'verified' : 'processed'}<span className="meta-divider">/</span><span className="mono">{files.length}</span> total{counts.failed > 0 && <span className="muted"> · {counts.failed} failed</span>}</span><span className="muted">{cloud ? 'Loaded records' : snapshot.paused ? 'Processing paused' : counts.active ? `${counts.active} files remaining` : 'All files processed'}</span></div></div><div className="section-toolbar"><div className="filter-tabs" aria-label="Filter upload queue">{(cloud ? [['all', 'All files']] : [['all', 'All files'], ['active', 'In progress'], ['done', 'Done'], ['failed', 'Failed']]).map(([key, label]) => <button key={key} className={filter === key ? 'selected' : ''} aria-pressed={filter === key} onClick={() => { setFilter(key); setPage(1); }}>{label}<span className="mono">{counts[key]}</span></button>)}</div>{!cloud && <button className="button button-small pause-button" disabled={loading} onClick={() => api.pause(!snapshot.paused)}><Icon name={snapshot.paused ? 'play' : 'pause'} size={13} />{snapshot.paused ? 'Resume' : 'Pause'}</button>}</div>{loading ? <Skeleton /> : <><div className="table-scroll"><table className="file-table upload-table"><caption className="sr-only">Uploaded files and processing status</caption><thead><tr><th scope="col">File name</th><th scope="col" className="numeric">Size</th><th scope="col">Status</th><th scope="col" className="numeric">Added</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead><tbody>{filtered.slice((currentPage - 1) * 10, currentPage * 10).map(file => <tr key={file.id}><td>
  <FileName file={file} onOpen={onOpen} />
  {snapshot.organizerEnabled && file.batchId && file.status === 'done' &&
    <a className="text-link batch-organizer-link" href={`#/organizer/${file.batchId}`}>Organize batch</a>}
</td><td className="mono numeric muted">{formatSize(file.size)}</td><td><div className="status-cell"><Status status={file.status} />{file.status === 'processing' && <progress className="row-progress" value={file.progress} max="100" aria-label={`${file.name} processing progress`} />}</div></td><td className="mono numeric muted">{formatTime(file.uploadedAt)}</td><td className="row-action">{cloud && file.status === 'incomplete' && <button className="inline-button" onClick={() => verifyUpload(file.id)} aria-label={`Verify ${file.name}`}>Verify</button>}{(!cloud || file.verified) && file.status === 'failed' && <button className="inline-button" onClick={() => retry(file.id)} aria-label={`Retry ${file.name}`}>Retry</button>}</td></tr>)}</tbody></table></div>{!filtered.length && <EmptyState title={filter === 'failed' ? 'No failed files' : 'No files in this view'}>{filter === 'all' ? (cloud ? 'Drop files above or browse to select files.' : 'Drop files above or run a sample burst.') : 'Files will appear here when their status changes.'}</EmptyState>}<Pagination total={filtered.length} page={currentPage} setPage={setPage} /></>}{cloud && snapshot.nextCursor && <button className="button" onClick={() => api.loadMore().catch(error => notify(error.message, 'error'))}>Load older files</button>}
  {cloud && snapshot.connectionError && <p className="error-message" role="alert">{snapshot.connectionError}</p>}
  {cloud ? <p className="caption">Workers process verified files from the queue. Use Verify if the transfer finished before the page closed. Select the file again if the transfer failed.</p> : <div className="processing-note"><Icon name="files" size={15} /><p>Files are detected, tagged, and indexed as workers become available.<br className="desktop-break" /> Open <a href="#/results">Results</a> to filter and search processed files.</p></div>}</section>{!cloud && <PipelineSummary snapshot={snapshot} />}</div></>;
}
