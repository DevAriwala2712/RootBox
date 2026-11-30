import { useState } from 'react';
import { api } from '../api/index.js';
import ConfirmAction from '../components/ConfirmAction.jsx';

const confirmCopy = {
  rename: ['Rename file?', 'Apply the new file name to the batch and Results.', 'Rename file'],
  revision: ['Save a new revision?', 'Rootbox will process the edited text as a new file in this batch. You can review both versions.', 'Save revision'],
  delete: ['Delete file?', 'Move this file to Removed files and clear its ZIP selection and checklist assignments.', 'Delete file'],
};

export default function OrganizerFileActions({ batchId, file, disabled, onChange, onMutation }) {
  const [mode, setMode] = useState('');
  const [value, setValue] = useState('');
  const [action, setAction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const settled = file.status === 'done' || file.status === 'failed';

  async function editText() {
    setError('');
    setBusy(true);
    try {
      const result = await api.getOrganizerText(batchId, file.id);
      setValue(result.text);
      setMode('revision');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    setBusy(true);
    onMutation(true);
    setError('');
    setAction('');
    try {
      const result = action === 'revision'
        ? await api.createOrganizerRevision(batchId, file.id, value)
        : await api.updateOrganizerFile(batchId, file.id, action, action === 'rename' ? { name: value } : undefined);
      setMode('');
      onChange(action === 'delete' ? null : result.file?.id || result.id || file.id);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
      onMutation(false);
    }
  }

  return <div className="organizer-file-actions">
    <div className="organizer-actions">
      <button className="button button-small" aria-expanded={Boolean(mode)} disabled={disabled || busy || !settled}
        onClick={() => { setError(''); setValue(file.name); setMode(mode ? '' : 'rename'); }}>Edit file</button>
      <button className="button button-small" disabled={disabled || busy || !settled}
        onClick={() => setAction('delete')}>Delete file</button>
    </div>
    {disabled && <p className="caption">Save the review to enable file actions.</p>}
    {error && <p className="error-message" role="alert">{error}</p>}
    {mode && <form className="organizer-edit-form" onSubmit={event => {
      event.preventDefault();
      setAction(mode);
    }}>
      {mode === 'rename' ? <>
        <label htmlFor="organizer-name">File name</label>
        <input id="organizer-name" value={value} required maxLength={255} disabled={busy || disabled}
          onChange={event => setValue(event.target.value)} />
      </> : <>
        <label htmlFor="organizer-text">File contents</label>
        <textarea id="organizer-text" className="mono" value={value} required rows={10} disabled={busy || disabled}
          onChange={event => setValue(event.target.value)} spellCheck={false} />
      </>}
      <div className="organizer-actions">
        {mode === 'rename' && file.editableText &&
          <button type="button" className="button button-small" disabled={busy || disabled} onClick={editText}>Edit text</button>}
        <button className="button button-small" disabled={busy || disabled || !value || (mode === 'rename' && value.trim() === file.name)}>
          {mode === 'rename' ? 'Review rename' : 'Review revision'}
        </button>
        <button type="button" className="inline-button" disabled={busy} onClick={() => setMode('')}>Cancel</button>
      </div>
    </form>}
    {action && <ConfirmAction title={confirmCopy[action][0]} detail={confirmCopy[action][1]}
      label={confirmCopy[action][2]} onCancel={() => setAction('')} onConfirm={apply} />}
  </div>;
}
