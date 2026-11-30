import { useEffect, useState } from 'react';
import { api } from '../api/index.js';
import { EmptyState, Skeleton } from '../components/ui.jsx';

export default function OrganizerHome() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    api.getOrganizerBatches().then(
      result => { if (current) setData(result.batches); },
      failure => { if (current) setError(failure.message); },
    );
    return () => { current = false; };
  }, []);
  return <>
    <div className="page-heading">
      <div><h1>Organizer</h1><p>Review upload batches and choose what to include in a ZIP.</p></div>
      <a className="button" href="#/upload">Upload files</a>
    </div>
    {error && <p className="error-message" role="alert">{error}</p>}
    {!data && !error && <Skeleton />}
    {data?.length === 0 && <EmptyState title="No upload batches">Upload files to create a batch.</EmptyState>}
    {data?.length > 0 && <div className="table-scroll"><table className="file-table" aria-label="Upload batches">
      <thead><tr><th scope="col">Batch</th><th scope="col">Files ready</th><th scope="col">Created</th></tr></thead>
      <tbody>{data.map(batch => <tr key={batch.id}>
        <td><a className="text-link" href={`#/organizer/${batch.id}`}>{batch.name}</a></td>
        <td className="mono">{batch.ready} / {batch.total}</td>
        <td className="mono">{new Date(batch.createdAt).toLocaleString()}</td>
      </tr>)}</tbody>
    </table></div>}
  </>;
}
