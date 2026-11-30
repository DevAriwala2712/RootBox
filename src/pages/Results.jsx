import { useEffect, useMemo, useState } from 'react';
import SelectionExport from './SelectionExport.jsx';
import { api } from '../api/index.js';
import { getSearchExcerpt } from '../api/search.js';
import { filterFiles, formatSize, formatTime } from '../api/model.js';
import { EmptyState, FileName, Icon, Pagination, SearchHighlight, Select, Skeleton } from '../components/ui.jsx';

export default function Results({ snapshot, loading, onOpen }) {
  const [query, setQuery] = useState(''); const [type, setType] = useState('all'); const [tag, setTag] = useState('all');
  const [remote, setRemote] = useState({ files: [], types: [], tags: [], total: 0, nextCursor: null });
  const [cursors, setCursors] = useState([null]);
  const [remoteLoading, setRemoteLoading] = useState(api.isCloud);
  const [remoteError, setRemoteError] = useState('');
  const [retryCount, setRetryCount] = useState(0);
  const [page, setPage] = useState(1); const [sort, setSort] = useState({ field: 'uploadedAt', direction: 'desc' });
  const cloud = api.isCloud;
  const selectable = cloud && snapshot.organizerEnabled;
  const [picked, setPicked] = useState([]);
  function toggle(file) {
    setPicked(previous => previous.some(item => item.id === file.id)
      ? previous.filter(item => item.id !== file.id) : [...previous, file]);
  }
  const cursor = cursors[page - 1];
  const recentlyCompleted = cloud ? snapshot.files.filter(file => file.status === 'done').length : 0;
  useEffect(() => {
    if (!cloud) return;
    let active = true;
    const timer = setTimeout(() => {
      setRemoteError('');
      api.searchLibrary({ query, type, tag, sort, cursor }).then(
        result => { if (active) { setRemote(result); setRemoteLoading(false); } },
        error => { if (active) { setRemoteError(error.message); setRemoteLoading(false); } },
      );
    }, 180);
    return () => { active = false; clearTimeout(timer); };
  }, [cloud, query, type, tag, sort, cursor, retryCount, recentlyCompleted]);
  const done = useMemo(() => snapshot.files.filter(f => f.status === 'done'), [snapshot.files]);
  const types = cloud ? remote.types : [...new Set(done.map(f => f.type))].sort();
  const tags = cloud ? remote.tags : [...new Set(done.flatMap(f => f.tags))].sort();
  const filtered = useMemo(() => filterFiles(done, { query, type, tag }).sort((a,b) => {
    const comparison = typeof a[sort.field] === 'number' ? a[sort.field] - b[sort.field] : a[sort.field].localeCompare(b[sort.field]);
    return sort.direction === 'asc' ? comparison : -comparison;
  }), [done, query, type, tag, sort]);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / 12)));
  const visible = cloud ? remote.files : filtered.slice((currentPage - 1) * 12, currentPage * 12);
  function resetPages() {
    setCursors([null]);
    setPage(1);
    if (cloud) setRemoteLoading(true);
  }
  function update(setter, value) { setter(value); resetPages(); }
  function nextPage() {
    setRemoteLoading(true);
    setCursors([...cursors.slice(0, page), remote.nextCursor]);
    setPage(page + 1);
  }
  function changeSort(field) { setSort({ field, direction: sort.field === field && sort.direction === 'asc' ? 'desc' : 'asc' }); resetPages(); }
  function heading(field, label, numeric = false) {
    return <th scope="col" className={numeric ? 'numeric' : ''} aria-sort={sort.field === field ? sort.direction === 'asc' ? 'ascending' : 'descending' : 'none'}><button className="sort-button" onClick={() => changeSort(field)}>{label}<Icon name="sort" size={12} /></button></th>;
  }
  function fileCell(file) {
    const excerpt = file.searchExcerpt ?? getSearchExcerpt(file.text, query);
    return <>
      <FileName file={file} query={query} onOpen={() => onOpen(file.id, file, query)} />
      {excerpt && <p className="result-excerpt"><SearchHighlight text={excerpt} query={query} /></p>}
    </>;
  }

  const activeFilters = query || type !== 'all' || tag !== 'all';
  return <><div className="page-heading"><div><div className="eyebrow">LIBRARY</div><h1>Results</h1><p>Processed files, classified and ready to search.</p></div><div className="result-total"><span className="mono">{(cloud ? remote.total : done.length).toLocaleString()}</span><span className="muted"> indexed files</span></div></div><div className="results-toolbar"><label className="search-field"><Icon name="search" size={17} /><span className="sr-only">Search processed files</span><input type="search" placeholder="Search files, tags, or extracted text…" value={query} maxLength={200} onChange={e => update(setQuery, e.target.value)} /><span className="search-hint">Search</span></label><Select label="Filter by file type" value={type} onChange={value => update(setType, value)}><option value="all">All file types</option>{types.map(t => <option key={t}>{t}</option>)}</Select><Select label="Filter by tag" value={tag} onChange={value => update(setTag, value)}><option value="all">All tags</option>{tags.map(t => <option key={t}>{t}</option>)}</Select></div>{selectable && <SelectionExport files={picked} remove={toggle} />}<div className="results-count"><span>{cloud ? `${visible.length} on this page` : `${filtered.length} ${filtered.length === 1 ? 'file' : 'files'}${activeFilters ? ' match your filters' : ' in your workspace'}`}</span>{activeFilters && <button className="inline-button" onClick={() => { setQuery(''); setType('all'); setTag('all'); resetPages(); }}>Clear filters</button>}<span className="results-note muted">Click a file to inspect its metadata</span></div>{remoteError ? <div role="alert" className="error-message">{remoteError} <button className="inline-button" onClick={() => setRetryCount(count => count + 1)}>Try again</button></div> : loading || remoteLoading ? <Skeleton rows={9} /> : <><div className="table-scroll"><table className="file-table results-table"><caption className="sr-only">Processed file results</caption><thead><tr>{selectable && <th scope="col">Select</th>}{heading('name', 'File name')}{heading('type', 'Type')}<th scope="col">Tags</th>{heading('size', 'Size', true)}{heading('uploadedAt', 'Uploaded', true)}</tr></thead><tbody>{visible.map(file => <tr key={file.id}>{selectable && <td><input type="checkbox" aria-label={'Select ' + file.name} checked={picked.some(item => item.id === file.id)} onChange={() => toggle(file)} /></td>}<td>{fileCell(file)}</td><td><span className="type-label"><SearchHighlight text={file.type} query={query} /></span>{file.duplicate && <span className="tag" style={{ marginLeft: 8 }}>Duplicate</span>}</td><td><div className="tags">{file.tags.map(t => <button key={t} className="tag tag-button" onClick={() => update(setTag, t)} aria-label={`Filter by tag ${t}`}><SearchHighlight text={t} query={query} /></button>)}</div></td><td className="mono numeric muted">{formatSize(file.size)}</td><td className="numeric"><time dateTime={new Date(file.uploadedAt).toISOString()} className="mono muted">{formatTime(file.uploadedAt)}</time></td></tr>)}</tbody></table></div>{!visible.length && <EmptyState title={activeFilters ? 'No matching files' : 'No processed files yet'}>{activeFilters ? 'Try another search term or clear your filters.' : <>Add files on the <a href="#/upload">Upload page</a> to start processing.</>}</EmptyState>}{cloud ? <div className="pagination"><span>Page {page}</span><div className="pagination-controls">
    <button className="button button-small" disabled={page === 1} onClick={() => { setRemoteLoading(true); setPage(page - 1); }}>Previous</button>
    <button className="button button-small" disabled={!remote.nextCursor} onClick={nextPage}>Next</button>
  </div></div> : <Pagination total={filtered.length} page={currentPage} setPage={setPage} perPage={12} />}</>}<div className="results-footnote"><Icon name="help" size={15} /><p>{api.isCloud ? 'Search covers the names, tags, types, and extracted text of all processed files in your account.' : 'Search covers names, tags, types, and text extracted from TXT, MD, CSV, and JSON uploads up to 1 MB. Demo documents include sample text.'}</p></div></>;
}
