import { useEffect, useRef, useState } from 'react';
import { api } from '../api/index.js';
import { formatSize } from '../api/model.js';

export default function SelectionExport({ files, remove }) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [error, setError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef(null);
  const bytes = files.reduce((sum, file) => sum + file.size, 0);
  const eligible = files.length > 0 && files.length <= 300 && bytes <= 100000000;
  const current = preview?.files === files;

  useEffect(() => {
    let active = true;
    let timer;
    async function refresh() {
      try {
        const result = await api.selectionHistory();
        if (active) { setJobs(result.exports); setHistoryError(''); }
      } catch (failure) {
        if (active) setHistoryError(failure.message);
      } finally {
        if (active) timer = setTimeout(refresh, 5000);
      }
    }
    refresh();
    return () => { active = false; clearTimeout(timer); };
  }, []);

  useEffect(() => {
    let active = true;
    setPreview(null);
    setError('');
    if (open && eligible) {
      api.previewSelection(files.map(file => file.id)).then(
        result => { if (active) setPreview({ files, paths: result.paths }); },
        failure => { if (active) setError(failure.message); },
      );
    }
    return () => { active = false; };
  }, [files, open, eligible]);

  async function build() {
    setBusy(true);
    setError('');
    try {
      if (request.current?.files !== files) request.current = { files, id: crypto.randomUUID() };
      const job = await api.buildSelection(files.map(file => file.id), request.current.id);
      setJobs(previous => [job, ...previous.filter(row => row.id !== job.id)]);
      request.current = null;
      setOpen(false);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  async function download(id) {
    try {
      const job = await api.selectionJob(id);
      if (!job.downloadUrl) throw new Error('The ZIP is unavailable or expired.');
      window.location.assign(job.downloadUrl);
    } catch (failure) { setError(failure.message); }
  }

  return <section className="organizer-section" aria-label="Cross-batch ZIP">
    <h2>Export selected files</h2>
    <p>Select files from any batch, then review them together.</p>
    <button className="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? 'Close review' : 'Review selection'} ({files.length})
    </button>
    {open && <div><p>{files.length} selected · {formatSize(bytes)}</p>
      <ul>{files.map((file, i) => <li key={file.id}>
        <strong>{file.name}</strong> · Batch {file.batchId} {current && <> · {preview.paths[i]}</>}
        {' '}<button className="inline-button" onClick={() => remove(file)}>Remove</button>
      </li>)}</ul>
      {!eligible && <p>Select 1 to 300 files totaling up to 100 MB.</p>}
      <button className="button button-primary" disabled={!eligible || !current || busy} onClick={build}>
        {busy ? 'Queuing ZIP…' : 'Build ZIP'}
      </button>
    </div>}
    {(error || historyError) && <p role="alert">{error || historyError}</p>}
    {jobs.length > 0 && <ul aria-label="Recent selection exports">{jobs.map(job => <li key={job.id}>
      {new Date(job.createdAt).toLocaleString()} · {job.status} {job.error}
      {job.status === 'ready' && <button className="button button-small" onClick={() => download(job.id)}>Download ZIP</button>}
    </li>)}</ul>}
  </section>;
}
