import { useEffect, useState } from 'react';
import { api } from '../api/index.js';
import { EmptyState, Skeleton, Status } from '../components/ui.jsx';

export default function Organizer({ batchId }) {
  const [files, setFiles] = useState(null);
  const [refreshing, setRefreshing] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const batch = await api.getBatchOrganizer(batchId);
        if (!active) return;
        setFiles(batch.files);
        setError('');
      } catch (failure) {
        if (active) setError(failure.message);
      } finally {
        if (active) setRefreshing(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [batchId, refresh]);

  return <>
    <div className="page-heading">
      <div>
        <h1>Organize batch</h1>
        <p>Folder suggestions based on file names and extracted text.</p>
      </div>
      <a className="text-link" href="#/upload">Back to uploads</a>
    </div>
    <div className="section-toolbar">
      <span className="muted">{files && <>{files.length} {files.length === 1 ? 'file' : 'files'}</>}</span>
      <button className="button button-small" disabled={refreshing} onClick={() => {
        setRefreshing(true);
        setRefresh(value => value + 1);
      }}>Refresh suggestions</button>
    </div>
    {error && <p className="error-message" role="alert">{error}</p>}
    {!files && refreshing && <Skeleton rows={4} />}
    {files?.length > 0 && <div className="table-scroll">
      <table className="file-table organizer-table" aria-label="Batch folder suggestions">
        <thead><tr>
          <th scope="col">File</th>
          <th scope="col">Status</th>
          <th scope="col">Suggested folder</th>
          <th scope="col">Reason</th>
        </tr></thead>
        <tbody>{files.map(file => <tr key={file.id}>
          <td>{file.name}</td>
          <td><Status status={file.status} /></td>
          <td>{file.folder ?? (file.status === 'failed' ? 'Unavailable' : 'Pending')}</td>
          <td className="muted">{file.reason}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {files?.length === 0 && <EmptyState title="No files in this batch">Choose another batch from Upload.</EmptyState>}
  </>;
}
