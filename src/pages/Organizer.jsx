import { useEffect, useState, useSyncExternalStore } from 'react';
import { api } from '../api/index.js';
import { formatSize } from '../api/model.js';
import { EmptyState, Icon, Skeleton, Status } from '../components/ui.jsx';
import ConfirmAction from '../components/ConfirmAction.jsx';
import OrganizerChecklist, { checklistStatus, organizerFileLabel } from './OrganizerChecklist.jsx';
import OrganizerExports from './OrganizerExports.jsx';
import OrganizerPreview from './OrganizerPreview.jsx';

const temporaryFile = name => /^(?:~\$|\.DS_Store$|Thumbs\.db$)|\.(?:tmp|temp|part|swp)$/i.test(name);

function FileReview({ files, review, setReview, selected, onPreview }) {
  const seen = new Map();
  for (const file of files) {
    if (file.sha256) seen.set(file.sha256, [...(seen.get(file.sha256) || []), file]);
  }
  const duplicateGroups = [...seen.values()].filter(group => group.length > 1);
  const folders = [...new Set([...review.folders, ...files.map(file => file.folder).filter(Boolean),
    ...Object.values(review.files).map(decision => decision.folder).filter(Boolean)])].sort();
  const [folder, setFolder] = useState('');

  function changeFile(id, patch) {
    setReview(current => ({ ...current, files: {
      ...current.files, [id]: { included: false, ...current.files[id], ...patch },
    } }));
  }

  function includeReady() {
    setReview(current => {
      const decisions = { ...current.files };
      for (const file of files) {
        if (file.status === 'done' && !temporaryFile(file.name) && !decisions[file.id]) {
          decisions[file.id] = { included: true, folder: null };
        }
      }
      return { ...current, files: decisions };
    });
  }

  function keepOnly(file, group) {
    setReview(current => {
      const decisions = { ...current.files };
      for (const copy of group) {
        decisions[copy.id] = { ...decisions[copy.id], included: copy.id === file.id };
      }
      return { ...current, files: decisions };
    });
  }

  return <section className="organizer-section" aria-labelledby="batch-files-title">
    <div className="organizer-section-heading">
      <div><h2 id="batch-files-title">Batch files</h2><p className="caption">Select a name to preview it. Choose a folder and include the files you want in the ZIP.</p></div>
      <button type="button" className="button button-small" onClick={includeReady}>Include ready files</button>
    </div>
    <form className="organizer-folder-form" onSubmit={event => {
      event.preventDefault();
      const name = folder.trim();
      if (!name) return;
      if (!folders.includes(name)) setReview(current => ({ ...current, folders: [...current.folders, name] }));
      setFolder('');
    }}>
      <label htmlFor="new-folder">New folder</label>
      <input id="new-folder" value={folder} placeholder="Folder name" maxLength={100} onChange={event => setFolder(event.target.value)} />
      <button className="button button-small" disabled={!folder.trim() || review.folders.length >= 50}>Add folder</button>
    </form>
    {duplicateGroups.length > 0 && <p className="caption organizer-duplicate-count">
      {duplicateGroups.length} {duplicateGroups.length === 1 ? 'group has' : 'groups have'} identical copies. Use <strong>Keep only this copy</strong> to choose one.
    </p>}
    <div className="table-scroll">
      <table className="file-table organizer-table" aria-label="Batch files and destinations">
        <thead><tr><th scope="col">File</th><th scope="col">Destination</th><th scope="col">In ZIP</th></tr></thead>
        <tbody>{files.map(file => {
          const decision = review.files[file.id];
          const group = seen.get(file.sha256);
          const temporary = temporaryFile(file.name);
          const title = organizerFileLabel(file, files);
          return <tr key={file.id} className={selected === file.id ? 'organizer-selected' : undefined}>
            <td>
              <button className="file-name organizer-file-name" onClick={() => onPreview(file.id)}
                aria-controls="organizer-preview" aria-pressed={selected === file.id}>
                <span className="file-glyph"><Icon name="files" size={16} /></span><span>{title}</span>
              </button>
              <div className="organizer-file-meta"><Status status={file.status} /><span className="mono">{formatSize(file.size)}</span></div>
              {temporary && <p className="caption">Temporary file. Consider leaving it out.</p>}
              {group?.length > 1 && <button className="inline-button" disabled={file.status !== 'done'}
                onClick={() => keepOnly(file, group)}>Keep only this copy</button>}
            </td>
            <td>
              <select aria-label={`Folder for ${title}`} value={decision?.folder || ''} disabled={file.status !== 'done'}
                onChange={event => changeFile(file.id, { folder: event.target.value || null })}>
                <option value="">{file.folder || 'Pending'}</option>
                {folders.map(name => <option key={name}>{name}</option>)}
              </select>
              <p className="caption">{file.reason}</p>
            </td>
            <td><label className="organizer-include">
              <input type="checkbox" checked={decision?.included ?? false} disabled={file.status !== 'done'}
                onChange={event => changeFile(file.id, { included: event.target.checked })} />
              <span className="sr-only">Include {title} in ZIP</span>
            </label></td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    {files.length === 0 && <EmptyState title="No files in this batch">Choose another batch from Organizer.</EmptyState>}
  </section>;
}

export default function Organizer({ batchId }) {
  const workspace = useSyncExternalStore(api.subscribe, api.getSnapshot);
  const [batch, setBatch] = useState(null);
  const [draft, setDraft] = useState(null);
  const [selected, setSelected] = useState(null);
  const [restore, setRestore] = useState(null);
  const [working, setWorking] = useState(true);
  const [fileMutating, setFileMutating] = useState(false);
  const [message, setMessage] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let current = true;
    api.getBatchOrganizer(batchId).then(result => {
      if (!current) return;
      setBatch(result);
      setDraft(previous => previous ?? result.review);
      setMessage('');
    }).catch(error => {
      if (current) setMessage(error.message);
    }).finally(() => {
      if (current) setWorking(false);
    });
    return () => { current = false; };
  }, [batchId, refresh]);

  function reload() {
    setWorking(true);
    setDraft(null);
    setRefresh(count => count + 1);
  }

  function preview(id) {
    setSelected(id);
    if (window.matchMedia('(max-width: 1000px)').matches) {
      requestAnimationFrame(() => document.getElementById('organizer-preview')?.scrollIntoView({ block: 'nearest' }));
    }
  }

  async function recover() {
    const id = restore.id;
    setRestore(null);
    setWorking(true);
    setMessage('');
    try {
      await api.updateOrganizerFile(batchId, id, 'restore');
      reload();
    } catch (error) {
      setMessage(error.message);
      setWorking(false);
    }
  }

  async function save() {
    setWorking(true);
    setMessage('');
    try {
      const result = await api.saveBatchReview(batchId, draft);
      setBatch(result);
      setDraft(result.review);
    } catch (error) {
      setMessage(error.message);
    } finally {
      setWorking(false);
    }
  }

  const files = batch?.files ?? [];
  const file = files.find(row => row.id === selected);
  const dirty = Boolean(draft && draft !== batch?.review);
  useEffect(() => {
    if (dirty || working || fileMutating || !batch) return;
    const settled = new Set(workspace.files.filter(row =>
      row.batchId === batchId && ['done', 'failed'].includes(row.status)
    ).map(row => row.id));
    if (batch.files.some(row => !['done', 'failed'].includes(row.status) && settled.has(row.id))) {
      setWorking(true);
      setDraft(null);
      setRefresh(count => count + 1);
    }
  }, [batch, batchId, dirty, working, fileMutating, workspace.files]);
  const included = files.filter(row => row.status === 'done' && draft?.files[row.id]?.included);
  const statusFor = item => checklistStatus(item, files.find(row => row.id === item.fileId), draft.files[item.fileId]);
  const complete = draft?.checklist.filter(item => statusFor(item) === 'Complete').length ?? 0;
  const missing = draft?.checklist.filter(item => item.required && statusFor(item) !== 'Complete').map(item => item.label) ?? [];

  return <>
    <div className="page-heading organizer-title">
      <div><a className="text-link" href="#/organizer">All batches</a><h1>Organize batch</h1>
        <p>{files[0] ? files[0].name : 'Review files and prepare your export.'}</p></div>
      <div className="organizer-actions">
        <button className="button button-small" disabled={working || fileMutating || dirty} onClick={reload}>Refresh batch</button>
        <button className="button button-primary" disabled={!dirty || working || fileMutating} onClick={save}>Save review</button>
      </div>
    </div>
    {message && <p className="error-message" role="alert">{message} {dirty && <button className="inline-button"
      onClick={reload}>Discard draft and reload</button>}</p>}
    {!batch && working && <Skeleton rows={5} />}
    {batch && draft && <>
      <div className="organizer-summary" aria-label="Batch review summary">
        <span><strong className="mono">{files.length}</strong> files</span>
        <span><strong className="mono">{included.length}</strong> included in ZIP</span>
        <span><strong className="mono">{complete}/{draft.checklist.length}</strong> checklist complete</span>
        <span className="muted" role="status">{working || fileMutating ? 'Updating batch…' : dirty ? 'Unsaved changes' : 'Review saved'}</span>
      </div>
      <div className="organizer-layout">
        <fieldset className="organizer-edit" disabled={working || fileMutating} aria-label="Edit batch review">
          <FileReview files={files} review={draft} setReview={setDraft} selected={selected} onPreview={preview} />
          <OrganizerChecklist review={draft} files={files} suggestions={batch.checklist}
            update={transform => setDraft(current => ({ ...current, checklist: transform(current.checklist) }))} />
          <OrganizerExports batchId={batchId} revision={batch.review.revision} included={included.length}
            bytes={included.reduce((total, row) => total + row.size, 0)} missing={missing} dirty={dirty} />
          {batch.removed?.length > 0 && <details className="organizer-section organizer-removed">
            <summary>Removed files ({batch.removed.length})</summary>
            <ul>{batch.removed.map(row => <li key={row.id}>{row.name}
              <button className="button button-small" disabled={dirty} onClick={() => setRestore(row)}>Restore</button>
            </li>)}</ul>
          </details>}
        </fieldset>
        <OrganizerPreview key={selected ?? 'empty'} batchId={batchId} file={file} disabled={dirty || working} closeDisabled={fileMutating}
          onMutation={setFileMutating}
          onClose={() => setSelected(null)} onChange={id => { setSelected(id); reload(); }} />
      </div>
    </>}
    {restore && <ConfirmAction title="Restore file?" detail={`${restore.name} will return to the batch.`}
      label="Restore file" onCancel={() => setRestore(null)} onConfirm={recover} />}
  </>;
}
