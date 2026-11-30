import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api } from './api/index.js';
import { FileDetails, Icon, Logo } from './components/ui.jsx';
import Upload from './pages/Upload.jsx';
import Results from './pages/Results.jsx';
import Dashboard from './pages/Dashboard.jsx';
import CloudDashboard from './pages/CloudDashboard.jsx';
import Legal from './pages/Legal.jsx';
import Organizer from './pages/Organizer.jsx';
import OrganizerHome from './pages/OrganizerHome.jsx';
import './file-inspector.css';

function getRoute() { return window.location.hash.replace(/^#\/?/, '').split('?')[0] || 'upload'; }
const routeLabels = { upload: 'Upload', results: 'Results', dashboard: 'Pipeline dashboard', organizer: 'Organize batch', terms: 'Terms of Service', privacy: 'Privacy Policy' };

function Connect({ onConnect, authError, loading }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const managed = api.usesManagedSignIn;
  const connecting = busy || (managed && loading);
  const message = error || authError;

  async function connect(event) {
    event.preventDefault();
    const token = managed ? undefined : new FormData(event.currentTarget).get('token');
    setError('');
    setBusy(true);
    try {
      await api.signIn(token);
      onConnect();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="legal-page">
    <h1>Connect to Rootbox</h1>
    <p className="legal-intro">{managed ? 'Sign in with your workspace account.' : 'Enter your workspace access token.'}</p>
    <form onSubmit={connect}>
      {!managed && <>
        <label htmlFor="access-token">Access token</label>
        <input id="access-token" name="token" type="password" required autoComplete="off"
          style={{ display: 'block', width: '100%', margin: '8px 0 16px', padding: 8 }} />
      </>}
      <button className="button button-primary" disabled={connecting}>
        {managed ? (connecting ? 'Signing in…' : 'Sign in') : (connecting ? 'Connecting…' : 'Connect')}
      </button>
      {message && <p className="error-message" role="alert">{message}</p>}
    </form>
  </section>;
}

export default function App() {
  const snapshot = useSyncExternalStore(api.subscribe, api.getSnapshot);
  const [routePath, setRoutePath] = useState(getRoute);
  const batchId = /^organizer\/([0-9a-f-]{36})$/i.exec(routePath)?.[1];
  const route = batchId ? 'organizer' : routePath; const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false); const [toast, setToast] = useState(null);
  const [resultFile, setResultFile] = useState(null);
  const [detailQuery, setDetailQuery] = useState('');
  const [selectedId, setSelectedId] = useState(null); const [burstBusy, setBurstBusy] = useState(false);
  const toastTimer = useRef(null); const main = useRef(null); const firstRoute = useRef(true);
  const detailTrigger = useRef(null);
  const restoreDetailFocus = useRef(false);
  const notify = useCallback((message, kind = 'success') => { clearTimeout(toastTimer.current); setToast({ message, kind }); toastTimer.current = setTimeout(() => setToast(null), kind === 'error' ? 14000 : 6000); }, []);
  const closeDetails = useCallback(() => {
    restoreDetailFocus.current = true;
    setSelectedId(null);
  }, []);
  useLayoutEffect(() => {
    if (selectedId !== null || !restoreDetailFocus.current) return;
    restoreDetailFocus.current = false;
    const trigger = detailTrigger.current;
    (trigger?.isConnected ? trigger : main.current)?.focus({ preventScroll: true });
  }, [selectedId]);
  useEffect(() => {
    let active = true;
    api.load().then(() => { if (active) { setRoutePath(getRoute()); setLoading(false); } }).catch(() => { if (active) { setLoading(false); setLoadError(true); } });
    const navigate = () => { setRoutePath(getRoute()); setSelectedId(null); };
    window.addEventListener('hashchange', navigate);
    return () => { active = false; window.removeEventListener('hashchange', navigate); api.stop(); };
  }, []);
  useEffect(() => {
    document.title = `Rootbox | ${routeLabels[route] || 'Page not found'}`;
    if (!firstRoute.current) main.current?.focus();
    firstRoute.current = false;
    window.scrollTo(0, 0);
  }, [routePath, route]);
  useEffect(() => () => clearTimeout(toastTimer.current), []);
  async function burst() {
    setBurstBusy(true);
    try { await api.burst(300); notify('300 demo files added to the queue.'); }
    catch { notify('The demo burst could not be started. Try again.', 'error'); }
    finally { setBurstBusy(false); }
  }
  async function retry(id) {
    try {
      await api.retry(id);
      notify('Retry requested.');
    } catch (error) {
      notify(error.message, 'error');
    }
  }
  const selected = !snapshot.authRequired && (
    snapshot.files.find(file => file.id === selectedId) || (resultFile?.id === selectedId ? resultFile : null)
  );
  const nav = [['upload', 'Upload', 'upload'], ['results', 'Results', 'files'],
    ...(snapshot.organizerEnabled ? [['organizer', 'Organizer', 'folder']] : []), ['dashboard', 'Dashboard', 'dashboard']];
  const cloud = api.isCloud;
  const done = snapshot.files.filter(file => file.status === 'done').length;
  const shared = {
    snapshot, loading, notify, onBurst: burst, busy: burstBusy,
    onOpen: (id, file = null, query = '') => {
      detailTrigger.current = document.activeElement;
      setResultFile(file);
      setDetailQuery(query);
      setSelectedId(id);
    },
  };
  return <>
    <a href="#main-content" className="skip-link" onClick={event => { event.preventDefault(); main.current?.focus(); }}>Skip to content</a>
    <div className="app-shell">
      <aside className="sidebar"><a href="#/upload" className="brand" aria-label="Rootbox home"><Logo /><span>rootbox<span className="brand-period">.</span></span></a><div className="workspace-label"><span className="workspace-monogram">R</span><div><strong>Rootbox workspace</strong><span>{cloud ? 'Connected environment' : 'Local environment'}</span></div><Icon name="chevron" size={13} /></div><div className="nav-label eyebrow">WORKSPACE</div><nav aria-label="Main navigation">{nav.map(([key, label, icon]) => <a key={key} href={`#/${key}`} className={`nav-link ${route === key ? 'active' : ''}`} aria-current={route === key ? 'page' : undefined}><Icon name={icon} size={17} /><span>{label}</span>{key === 'upload' && snapshot.metrics.queueDepth > 0 && <span className="nav-count mono">{snapshot.metrics.queueDepth}</span>}{key === 'results' && <span className="nav-count mono">{done}</span>}</a>)}</nav><div className="sidebar-bottom"><div className="environment-label"><span className="status-dot" /><span>{cloud ? 'Cloud upload mode' : 'Local simulation'}</span><span className="mono">v0.1</span></div><p>{cloud ? 'Uploads are stored in the configured object store.' : 'Files are processed in this session. No cloud connection required.'}</p><div className="sidebar-rule" /><a href="#/privacy"><Icon name="help" size={15} />Data & privacy</a></div></aside>
      <div className="app-body">
        <header className="topbar"><div className="breadcrumb"><Icon name="folder" size={16} /><span>Workspace</span><span className="breadcrumb-slash">/</span><strong>{routeLabels[route] || 'Not found'}</strong></div><div className="topbar-right"><span className="demo-badge">{cloud ? 'CLOUD' : 'DEMO'}</span><span className="topbar-status"><span className="status-dot" />{cloud ? (snapshot.connectionError ? 'Connection interrupted' : 'Upload service') : snapshot.paused ? 'Pipeline paused' : 'Pipeline operational'}</span>{cloud && !snapshot.authRequired && <button className="button button-small" onClick={() => { setSelectedId(null); setResultFile(null); api.signOut(); }}>Sign out</button>}<span className="avatar" aria-label="Rootbox workspace">RB</span></div></header>
        <div className={`workspace-content${selected ? ' has-file-inspector' : ''}`}>
          <main ref={main} id="main-content" tabIndex={-1} className={`main-content ${route === 'dashboard' ? 'dashboard-content' : ''}`}>
            {cloud && ['terms', 'privacy'].includes(route) ? <Legal kind={route} cloud />
              : cloud && snapshot.authRequired ? <Connect onConnect={() => setLoadError(false)} authError={snapshot.authError} loading={loading} />
              : (loadError && (!cloud || snapshot.connectionError)) ? <div className="empty-state"><h1>Workspace unavailable</h1><p>Reload the page to try again.</p><button className="button" onClick={() => window.location.reload()}>Reload workspace</button></div>
              : cloud && route === 'organizer' && batchId ? <Organizer key={batchId} batchId={batchId} />
              : cloud && route === 'organizer' && snapshot.organizerEnabled ? <OrganizerHome />
              : route === 'upload' ? <Upload {...shared} />
              : route === 'results' ? <Results {...shared} />
              : route === 'dashboard' ? cloud ? <CloudDashboard /> : <Dashboard {...shared} />
              : ['terms', 'privacy'].includes(route) ? <Legal kind={route} />
              : <div className="empty-state"><h1>Page not found</h1><a href="#/upload">Return to uploads</a></div>}
          </main>
          {selected && <div className="file-inspector-rail">
            <FileDetails key={selected.id} file={selected} query={detailQuery} onClose={closeDetails}
              onRetry={!cloud || selected.verified ? retry : undefined} loadPreview={cloud ? api.getFile : undefined}
              downloadFile={cloud ? api.downloadFile : undefined} />
          </div>}
        </div>
        <footer className="footer"><span>Rootbox <span className="footer-divider">/</span> File ingestion workspace</span><div><a href="#/terms">Terms of Service</a><a href="#/privacy">Privacy Policy</a><span className="mono">{cloud ? 'CLOUD' : 'LOCAL'}</span></div></footer>
      </div>
    </div>
    {toast && <div className={`toast ${toast.kind === 'error' ? 'toast-error' : ''}`} role={toast.kind === 'error' ? 'alert' : 'status'}><span>{toast.message}</span><button className="icon-button" aria-label="Dismiss notification" onClick={() => setToast(null)}><Icon name="close" size={15} /></button></div>}
  </>;
}
