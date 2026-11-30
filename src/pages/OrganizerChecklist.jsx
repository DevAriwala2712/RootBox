const preset = [
  ['Project proposal', 'project proposal', 'proposal'],
  ['Architecture diagram', 'architecture diagram', 'architecture'],
  ['Demo', 'demo', 'demonstration'],
  ['Source code', 'source code', 'repository'],
  ['Project report', 'project report', 'report'],
].map(([label, ...keywords]) => ({ label, keywords, required: true, fileId: null }));

export function checklistStatus(item, file, decision, candidates = []) {
  if (file?.status === 'done' && decision?.included) return 'Complete';
  return file || candidates.length ? 'Needs review' : 'Missing';
}

export function organizerFileLabel(file, files) {
  const peers = files.filter(row => row.name === file.name && Boolean(row.revisionOf) === Boolean(file.revisionOf));
  const index = peers.findIndex(row => row.id === file.id);
  if (file.revisionOf) return `${file.name} (revision ${index + 2})`;
  if (peers.length > 1) return `${file.name} (file ${index + 1})`;
  return file.name;
}

export default function OrganizerChecklist({ review, files, suggestions = [], update }) {
  function setItem(index, patch) {
    update(items => items.map((item, i) => i === index ? { ...item, ...patch } : item));
  }
  return <section className="organizer-section" aria-labelledby="checklist-title">
    <div className="organizer-section-heading">
      <div><h2 id="checklist-title">Submission checklist</h2>
        <p className="caption">Assign a file and include it in the ZIP to complete an item.</p></div>
      <div className="organizer-actions">
        {!review.checklist.length && <button className="button button-small" onClick={() => update(() => preset)}>Semester submission</button>}
        <button className="button button-small" disabled={review.checklist.length >= 30} onClick={() => update(
          items => [...items, { label: 'New item', keywords: [], required: true, fileId: null }]
        )}>Add item</button>
      </div>
    </div>
    {review.checklist.length > 0 && <div className="table-scroll">
      <table className="file-table organizer-checklist" aria-label="Submission checklist">
        <thead><tr><th scope="col">Item</th><th scope="col">Assigned file</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{review.checklist.map((item, index) => {
          const file = files.find(row => row.id === item.fileId);
          const decision = review.files[item.fileId];
          const candidates = suggestions[index]?.candidates ?? [];
          return <tr key={index}>
            <td>
              <input aria-label={`Item ${index + 1} label`} value={item.label} maxLength={100} onChange={event => setItem(index, { label: event.target.value })} />
              <label className="organizer-required"><input type="checkbox" checked={item.required}
                onChange={event => setItem(index, { required: event.target.checked })} /> Required</label>
            </td>
            <td><select aria-label={`File for ${item.label}`} value={item.fileId || ''} onChange={event => setItem(index, { fileId: event.target.value || null })}>
              <option value="">Choose a file</option>
              {files.map(row => <option key={row.id} value={row.id}>{organizerFileLabel(row, files)}</option>)}
            </select>
            {file && !decision?.included && <p className="caption">Excluded from ZIP. Include it or choose a replacement.</p>}
            {candidates.length > 0 && <div className="organizer-candidates">{candidates.map(candidate => {
              const match = files.find(row => row.id === candidate.fileId);
              return match && <button className="inline-button" key={match.id} title={`Matched ${candidate.keyword}`}
                onClick={() => setItem(index, { fileId: match.id })}>Assign {match.name}</button>;
            })}</div>}
            </td>
            <td>{checklistStatus(item, file, decision, candidates)}</td>
            <td><button className="icon-button" aria-label={`Remove ${item.label}`} onClick={() => update(items => items.filter((_, i) => i !== index))}>×</button></td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
  </section>;
}
