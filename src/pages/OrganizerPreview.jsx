import { useEffect, useState } from 'react';
import { api } from '../api/index.js';
import { formatSize } from '../api/model.js';
import { Icon, SearchHighlight, Skeleton, Status, Tag } from '../components/ui.jsx';

import OrganizerFileActions from './OrganizerFileActions.jsx';

export default function OrganizerPreview({ batchId, file, disabled, closeDisabled, onClose, onChange, onMutation }) {
  const [details, setDetails] = useState(null);
  const [error, setError] = useState('');
  const [imageError, setImageError] = useState(false);
  const id = file?.id;
  const status = file?.status;
  useEffect(() => {
    if (!id) return;
    let current = true;
    api.getFile(id).then(
      result => { if (current) { setDetails(result); setError(''); setImageError(false); } },
      failure => { if (current) setError(failure.message); },
    );
    return () => { current = false; };
  }, [id, status]);
  return <aside className={file ? "organizer-preview" : "organizer-preview organizer-preview-empty"} aria-label="File preview" id="organizer-preview">
    <div className="organizer-preview-heading">
      <h2>File preview</h2>
      {file && <button className="icon-button" aria-label="Close preview" disabled={closeDisabled} onClick={onClose}><Icon name="close" /></button>}
    </div>
    {!file ? <p className="muted">Select a file to inspect its contents.</p> : <>
      <h3>{file.name}</h3>
      <OrganizerFileActions batchId={batchId} file={file} disabled={disabled} onChange={onChange} onMutation={onMutation} />
      <div className="organizer-preview-meta"><Status status={file.status} /><span className="mono">{formatSize(file.size)}</span></div>
      {error && <p className="error-message" role="alert">{error}</p>}
      {!details && !error && <Skeleton rows={3} />}
      {details && <>
        {details.tags?.length > 0 && <div className="organizer-preview-tags">{details.tags.map(tag => <Tag key={tag}>{tag}</Tag>)}</div>}
        {details.previewUrl && !imageError && <img className="organizer-preview-image" src={details.previewUrl}
          onError={() => setImageError(true)} alt={`Thumbnail of ${file.name}`} referrerPolicy="no-referrer" />}
        {details.error && <p className="error-message">{details.error}</p>}
        {details.note && <p className="caption">{details.note}</p>}
        <h4 className="section-label">Extracted text</h4>
        <div className="text-preview organizer-source" tabIndex={0} aria-label="Extracted text">
          {details.text ? <SearchHighlight text={details.text} query={file.keyword ?? ''} />
            : 'There is no extracted text for this file.'}
        </div>
      </>}
    </>}
  </aside>;
}
