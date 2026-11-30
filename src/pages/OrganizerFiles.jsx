import { useEffect, useRef, useState } from 'react';
import { formatSize } from '../api/model.js';
import { applyReviewDecision, filterReviewFiles, visibleReadySelection } from '../api/organizerReview.js';
import { EmptyState, Icon, Status } from '../components/ui.jsx';
import { organizerFileLabel } from './OrganizerChecklist.jsx';

const temporaryFile = name => /^(?:~\$|\.DS_Store$|Thumbs\.db$)|\.(?:tmp|temp|part|swp)$/i.test(name);
const reviewFilters = {
  all: 'All files',
  'needs-folder': 'Needs a folder',
  included: 'Included in ZIP',
  excluded: 'Outside ZIP',
  pending: 'Pending or failed',
};

export default function OrganizerFiles({ files, review, setReview, previewId, onPreview }) {
  const [query, setQuery] = useState('');
  const [view, setView] = useState('all');
  const [selection, setSelection] = useState(new Set());
  const [folder, setFolder] = useState('');
  const [destination, setDestination] = useState('');
  const selectAll = useRef(null);
  const seen = new Map();
  for (const file of files) {
    if (file.sha256) seen.set(file.sha256, [...(seen.get(file.sha256) || []), file]);
  }
  const duplicateGroups = [...seen.values()].filter(group => group.length > 1).length;
  const folders = [...new Set([...review.folders, ...files.map(file => file.folder).filter(Boolean),
    ...Object.values(review.files).map(decision => decision.folder).filter(Boolean)])].sort();
  const visible = filterReviewFiles(files, review.files, query, view);
  const { available, selected, all, some } = visibleReadySelection(visible, selection);
  const selectedIds = new Set(selected);
  const untouched = visible.filter(file => file.status === 'done' &&
    !temporaryFile(file.name) && !review.files[file.id]).map(file => file.id);

  useEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = some;
  }, [some]);

  useEffect(() => {
    if (selection.size !== selected.length) setSelection(new Set(selected));
  }, [selected, selection]);

  function filter(update) {
    update();
    setSelection(new Set());
  }

  function changeFiles(ids, patch) {
    setReview(current => applyReviewDecision(current, ids, patch));
  }

  function selectFile(id, checked) {
    if (checked) selectedIds.add(id);
    else selectedIds.delete(id);
    setSelection(selectedIds);
  }

  function keepOnly(file, group) {
    setReview(current => {
      const excluded = group.filter(copy => copy.id !== file.id).map(copy => copy.id);
      const next = applyReviewDecision(current, excluded, { included: false });
      return applyReviewDecision(next, [file.id], { included: true });
    });
  }

  return <section className="organizer-section" aria-labelledby="batch-files-title">
    <div className="organizer-section-heading">
      <div><h2 id="batch-files-title">Batch files</h2><p className="caption">Open a file to preview it. Use the ZIP column to include individual files.</p></div>
      <button type="button" className="button button-small" disabled={!untouched.length}
        title="Include visible ready files without changing existing decisions or adding temporary files"
        onClick={() => changeFiles(untouched, { included: true })}>
        {view === 'all' && !query.trim() ? 'Include ready files' : 'Include visible ready files'}
      </button>
    </div>
    <div className="organizer-filters">
      <label>Find a file<input type="search" value={query} placeholder="Search filenames" onChange={event => filter(() => setQuery(event.target.value))} /></label>
      <label>Review filter<select aria-label="Filter by review status" value={view}
        onChange={event => filter(() => setView(event.target.value))}>
        {Object.entries(reviewFilters).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select></label>
    </div>
    <div className="organizer-bulk" aria-label="Bulk file actions" role="group">
      <div className="organizer-bulk-selection">
        <label className="organizer-select-all">
          <input ref={selectAll} type="checkbox" aria-label="Select all visible ready files"
            checked={all} disabled={!available.length}
            onChange={event => setSelection(new Set(event.target.checked ? available : []))} />
          Select all ready
        </label>
        <span className="caption" role="status">{selected.length} selected · {visible.length} shown</span>
        {selected.length > 0 && <button className="inline-button" onClick={() => setSelection(new Set())}>Clear selection</button>}
      </div>
      <div className="organizer-actions">
        <select aria-label="Bulk destination" value={destination} onChange={event => setDestination(event.target.value)}>
          <option value="">Choose destination</option>
          {folders.map(name => <option key={name}>{name}</option>)}
        </select>
        <button className="button button-small" disabled={!selected.length || !destination}
          onClick={() => changeFiles(selected, { folder: destination })}>Move selected</button>
        <button className="button button-small" disabled={!selected.length}
          onClick={() => changeFiles(selected, { included: true })}>Include selected</button>
        <button className="button button-small" disabled={!selected.length}
          onClick={() => changeFiles(selected, { included: false })}>Exclude selected</button>
      </div>
    </div>
    <form className="organizer-folder-form" onSubmit={event => {
      event.preventDefault();
      const name = folder.trim();
      if (!name) return;
      if (!folders.includes(name)) setReview(current => ({ ...current, folders: [...current.folders, name] }));
      setDestination(name);
      setFolder('');
    }}>
      <label htmlFor="new-folder">New folder</label>
      <input id="new-folder" value={folder} placeholder="Folder name" maxLength={100} onChange={event => setFolder(event.target.value)} />
      <button className="button button-small" disabled={!folder.trim() || review.folders.length >= 50}>Add folder</button>
    </form>
    {duplicateGroups > 0 && <p className="caption organizer-duplicate-count">
      {duplicateGroups} {duplicateGroups === 1 ? 'group has' : 'groups have'} identical copies. Use <strong>Keep only this copy</strong> to choose one.
    </p>}
    {visible.length > 0 && <div className="table-scroll">
      <table className="file-table organizer-table" aria-label="Batch files and destinations">
        <thead><tr><th scope="col"><span className="sr-only">Select file</span></th><th scope="col">File</th>
          <th scope="col">Destination</th><th scope="col">In ZIP</th></tr></thead>
        <tbody>{visible.map(file => {
          const decision = review.files[file.id];
          const group = seen.get(file.sha256);
          const label = organizerFileLabel(file, files);
          return <tr key={file.id} className={previewId === file.id ? 'organizer-selected' : undefined}>
            <td><label className="organizer-row-toggle">
              <input type="checkbox" aria-label={`Select ${label}`} checked={selectedIds.has(file.id)} disabled={file.status !== 'done'}
                onChange={event => selectFile(file.id, event.target.checked)} />
            </label></td>
            <td>
              <button className="file-name organizer-file-name" onClick={() => onPreview(file.id)}
                aria-controls="organizer-preview" aria-pressed={previewId === file.id}>
                <span className="file-glyph"><Icon name="files" size={16} /></span><span>{label}</span>
              </button>
              <div className="organizer-file-meta"><Status status={file.status} /><span className="mono">{formatSize(file.size)}</span></div>
              {temporaryFile(file.name) && <p className="caption">Temporary file. Consider leaving it out.</p>}
              {group?.length > 1 && <button className="inline-button" disabled={file.status !== 'done'}
                onClick={() => keepOnly(file, group)}>Keep only this copy</button>}
            </td>
            <td>
              <select aria-label={`Folder for ${label}`} value={decision?.folder || ''} disabled={file.status !== 'done'}
                onChange={event => changeFiles([file.id], { folder: event.target.value || null })}>
                <option value="">{file.folder || 'Pending'}{file.folder && ' (suggested)'}</option>
                {folders.map(name => <option key={name}>{name}</option>)}
              </select>
              <p className="caption">{file.reason}</p>
            </td>
            <td><label className="organizer-row-toggle">
              <input type="checkbox" aria-label={`Include ${label} in ZIP`} checked={decision?.included ?? false} disabled={file.status !== 'done'}
                onChange={event => changeFiles([file.id], { included: event.target.checked })} />
            </label></td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
    {visible.length === 0 && <EmptyState title={files.length ? 'No matching files' : 'No files in this batch'}>
      {files.length ? 'Change your search or filter to see more files.' : 'Choose another batch from Organizer.'}
    </EmptyState>}
  </section>;
}
