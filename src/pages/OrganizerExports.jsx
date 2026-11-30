import { useEffect, useState } from 'react';
import { api } from '../api/index.js';
import { formatSize } from '../api/model.js';

const running = job => job.status === 'queued' || job.status === 'building';
const labels = { queued: 'Queued', building: 'Building', ready: 'Ready', failed: 'Failed' };

export default function OrganizerExports({ batchId, revision, included, bytes, missing, dirty, onEditFiles }) {
  const [jobs, setJobs] = useState([]);
  const [confirmation, setConfirmation] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [change, setChange] = useState(0);
  const hasMissing = missing.length > 0;

  useEffect(() => {
    if (!hasMissing) setConfirmation(false);
  }, [hasMissing]);

  useEffect(() => {
    let current = true;
    let timer;
    let activeJob = jobs.some(running);
    let failures = 0;
    async function load() {
      try {
        const result = await api.getBatchExports(batchId);
        if (!current) return;
        failures = 0;
        setJobs(result.exports);
        setError('');
        activeJob = result.exports.some(running);
        if (activeJob) timer = setTimeout(load, 2000);
      } catch (failure) {
        if (!current) return;
        setError(failure.message);
        failures += 1;
        if (activeJob || failures < 3) timer = setTimeout(load, 4000);
      }
    }
    load();
    return () => { current = false; clearTimeout(timer); };
  }, [batchId, change]);

  async function start(allowIncomplete) {
    setConfirmation(false);
    setPending(true);
    setError('');
    try {
      const job = await api.createBatchExport(batchId, { revision, allowIncomplete });
      setJobs(current => [job, ...current]);
      setChange(value => value + 1);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  async function download(id) {
    setError('');
    try {
      const job = await api.getBatchExport(batchId, id);
      if (!job.downloadUrl) throw new Error('This ZIP is no longer available.');
      const link = document.createElement('a');
      link.href = job.downloadUrl;
      link.referrerPolicy = 'no-referrer';
      link.click();
    } catch (failure) {
      setError(failure.message);
    }
  }

  const canBuild = included > 0 && bytes <= 100_000_000 && !dirty && !pending && !jobs.some(running);
  return <section className="organizer-section organizer-exports" aria-labelledby="export-title">
    <div className="organizer-section-heading">
      <div><h2 id="export-title">ZIP export</h2>
        <p className="caption">{included} {included === 1 ? 'file' : 'files'} · {formatSize(bytes)} selected</p></div>
      <button className="button button-primary" disabled={!canBuild} onClick={() => hasMissing ? setConfirmation(true) : start(false)}>
        {pending ? 'Queuing…' : 'Build ZIP'}
      </button>
    </div>
    {dirty && <p className="caption">Save the review before building a ZIP.</p>}
    {!included && <button className="inline-button" onClick={onEditFiles}>Choose files to include</button>}
    {bytes > 100_000_000 && <p className="error-message">The selected files exceed the 100 MB limit.</p>}
    {confirmation && hasMissing && <div className="organizer-confirmation">
      <p>Required items still need an included file: {missing.join(', ')}.</p>
      <div className="organizer-actions">
        <button className="button" onClick={() => setConfirmation(false)}>Cancel</button>
        <button className="button button-primary" disabled={!canBuild} onClick={() => start(true)}>Build ZIP anyway</button>
      </div>
    </div>}
    {error && <p className="error-message" role="alert">{error}</p>}
    {jobs.length > 0 && <ul className="organizer-export-list">
      {jobs.map(job => <li key={job.id}>
        <div><strong role="status">{labels[job.status]}</strong><span className="caption"> · {new Date(job.createdAt).toLocaleString()}</span>
          {job.error && <p className="error-message">{job.error}</p>}</div>
        {job.status === 'ready' && <button className="button button-small" onClick={() => download(job.id)}>Download ZIP</button>}
      </li>)}
    </ul>}
  </section>;
}
