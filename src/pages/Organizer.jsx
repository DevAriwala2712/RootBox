import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api } from '../api/index.js';
import { Skeleton } from '../components/ui.jsx';
import ConfirmAction from '../components/ConfirmAction.jsx';
import OrganizerChecklist, { checklistStatus } from './OrganizerChecklist.jsx';
import OrganizerExports from './OrganizerExports.jsx';
import OrganizerPreview from './OrganizerPreview.jsx';
import OrganizerFiles from './OrganizerFiles.jsx';

const stages = [
  ['files', 'Files'],
  ['checklist', 'Checklist'],
  ['export', 'ZIP export'],
];

export default function Organizer({ batchId }) {
  const workspace = useSyncExternalStore(api.subscribe, api.getSnapshot);
  const [batch, setBatch] = useState(null);
  const [draft, setDraft] = useState(null);
  const [selected, setSelected] = useState(null);
  const [activeStage, setActiveStage] = useState('files');
  const tabs = useRef(null);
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
      setDraft(result.review);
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
    setRefresh(count => count + 1);
  }

  function openStage(stage, focus = false) {
    setActiveStage(stage);
    if (focus) tabs.current?.querySelector(`#organizer-tab-${stage}`)?.focus();
  }

  function navigateStages(event) {
    const current = stages.findIndex(([id]) => id === activeStage);
    const indices = {
      ArrowRight: (current + 1) % stages.length,
      ArrowLeft: (current + stages.length - 1) % stages.length,
      Home: 0,
      End: stages.length - 1,
    };
    const next = indices[event.key];
    if (next === undefined) return;
    event.preventDefault();
    openStage(stages[next][0], true);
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
    if (dirty || working || fileMutating || message || !batch) return;
    const settled = new Set(workspace.files.filter(row =>
      row.batchId === batchId && ['done', 'failed'].includes(row.status)
    ).map(row => row.id));
    if (batch.files.some(row => !['done', 'failed'].includes(row.status) && settled.has(row.id))) {
      setWorking(true);
      setRefresh(count => count + 1);
    }
  }, [batch, batchId, dirty, working, fileMutating, message, workspace.files]);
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
      <div className="organizer-tabs" ref={tabs} role="tablist" aria-label="Batch review steps" onKeyDown={navigateStages}>
        {stages.map(([id, label]) => <button key={id} type="button" role="tab" id={`organizer-tab-${id}`}
          aria-controls={`organizer-panel-${id}`} aria-selected={activeStage === id} tabIndex={activeStage === id ? 0 : -1}
          onClick={() => openStage(id)}>{label}</button>)}
      </div>
      <section id="organizer-panel-files" className="organizer-stage" role="tabpanel" aria-labelledby="organizer-tab-files"
        hidden={activeStage !== 'files'} tabIndex={0}>
        <div className="organizer-layout">
          <fieldset className="organizer-edit" disabled={working || fileMutating} aria-label="Edit batch files">
            <OrganizerFiles files={files} review={draft} setReview={setDraft} previewId={selected} onPreview={preview} />
            {batch.removed?.length > 0 && <details className="organizer-section organizer-removed">
              <summary>Removed files ({batch.removed.length})</summary>
              <ul>{batch.removed.map(row => <li key={row.id}>{row.name}
                <button className="button button-small" disabled={dirty} onClick={() => setRestore(row)}>Restore</button>
              </li>)}</ul>
            </details>}
          </fieldset>
          <OrganizerPreview key={selected ?? 'empty'} batchId={batchId} file={file} disabled={dirty || working}
            closeDisabled={fileMutating} onMutation={setFileMutating}
            onClose={() => setSelected(null)} onChange={id => { setSelected(id); reload(); }} />
        </div>
      </section>
      <section id="organizer-panel-checklist" className="organizer-stage" role="tabpanel" aria-labelledby="organizer-tab-checklist"
        hidden={activeStage !== 'checklist'} tabIndex={0}>
        <fieldset className="organizer-edit" disabled={working || fileMutating} aria-label="Edit checklist">
          <OrganizerChecklist review={draft} files={files} suggestions={batch.checklist}
            update={transform => setDraft(current => ({ ...current, checklist: transform(current.checklist) }))} />
        </fieldset>
      </section>
      <section id="organizer-panel-export" className="organizer-stage" role="tabpanel" aria-labelledby="organizer-tab-export"
        hidden={activeStage !== 'export'} tabIndex={0}>
        <fieldset className="organizer-edit" disabled={working || fileMutating} aria-label="Build and download ZIP">
          <OrganizerExports batchId={batchId} revision={batch.review.revision} included={included.length}
            bytes={included.reduce((total, row) => total + row.size, 0)} missing={missing} dirty={dirty}
            onEditFiles={() => openStage('files', true)} />
        </fieldset>
      </section>
    </>}
    {restore && <ConfirmAction title="Restore file?" detail={`${restore.name} will return to the batch.`}
      label="Restore file" onCancel={() => setRestore(null)} onConfirm={recover} />}
  </>;
}
