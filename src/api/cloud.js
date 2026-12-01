import { createCognitoAuth } from './cognito.js';

const TOKEN_KEY = 'rootbox-access-token';
const COGNITO_TOKEN_KEY = 'rootbox-cognito-access-token';
const BATCH_SIZE = 300;
const PAGE_SIZE = 100;

export function createCloudApi(baseUrl, { cognito, browser = window } = {}) {
  const managedLogin = cognito && createCognitoAuth(cognito, browser);
  const { sessionStorage } = browser;
  const tokenKey = managedLogin ? COGNITO_TOKEN_KEY : TOKEN_KEY;
  let token = sessionStorage.getItem(tokenKey);
  let callbackHandled = !managedLogin;
  let callback;
  let timer;
  let generation = 0;
  let requestId = 0;
  let pages = 1;
  let loadingOlder = false;
  const listeners = new Set();
  const transferring = new Set();
  const errors = new Map();
  let snapshot = {
    files: [], nextCursor: null, authRequired: !token, authError: null, connectionError: null,
    organizerEnabled: false, metrics: { queueDepth: 0 }, history: [], events: [],
  };

  function publish(update) {
    snapshot = { ...snapshot, ...update };
    listeners.forEach(listener => listener());
  }

  function stop() {
    generation += 1;
    clearTimeout(timer);
  }

  function reset() {
    stop();
    pages = 1;
    loadingOlder = false;
    errors.clear();
    transferring.clear();
    publish({ files: [], nextCursor: null, authRequired: !token, authError: null, connectionError: null,
      organizerEnabled: false });
  }

  function clearSession() {
    callbackHandled = true;
    callback = undefined;
    token = null;
    sessionStorage.removeItem(tokenKey);
    reset();
  }

  async function request(path, { method = 'GET', body } = {}) {
    const currentToken = token;
    const response = await browser.fetch(baseUrl + path, {
      method, cache: 'no-store', signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + currentToken, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    if (response.status === 401 && currentToken === token) {
      clearSession();
    }
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(typeof data?.detail === 'string' ? data.detail : 'Request failed (' + response.status + ').');
    }
    return response.json();
  }

  function showFile(file) {
    return {
      ...file, uploadedAt: file.uploadedAt || file.createdAt, verified: Boolean(file.uploadedAt), cloud: true,
      type: file.type || 'Pending detection', status: file.status === 'uploading' && !transferring.has(file.id) ? 'incomplete' : file.status,
      error: errors.get(file.id) || file.error,
    };
  }

  function upsert(file) {
    publish({ files: [showFile(file), ...snapshot.files.filter(row => row.id !== file.id)] });
  }

  function organizerFilePath(batchId, fileId) {
    return '/v1/batches/' + encodeURIComponent(batchId) + '/organizer/files/' + encodeURIComponent(fileId);
  }

  async function transferUpload(item, file, completePath, scope = generation) {
    const response = await browser.fetch(item.url, {
      method: 'PUT', headers: item.headers, body: file, signal: AbortSignal.timeout(300000),
    });
    if (scope !== generation) return;
    if (!response.ok && response.status !== 412) throw new Error('Transfer failed. Select the file to try again.');
    return request(completePath, { method: 'POST' });
  }

  async function refresh() {
    const scope = generation;
    const id = ++requestId;
    const files = [];
    let nextCursor = null;
    let organizerEnabled = false;
    for (let page = 0; page < pages; page += 1) {
      const result = await request('/v1/files?limit=' + PAGE_SIZE + (nextCursor ? '&cursor=' + nextCursor : ''));
      if (scope !== generation || id !== requestId) return;
      files.push(...result.files.map(showFile));
      nextCursor = result.nextCursor;
      if (page === 0) organizerEnabled = result.features?.organizer === true;
      if (!nextCursor) break;
    }
    if (scope === generation && id === requestId) publish({ files, nextCursor, organizerEnabled, connectionError: null });
  }

  async function load() {
    stop();
    const scope = generation;
    if (!callbackHandled) {
      callback ??= managedLogin.complete().then(accessToken => ({ accessToken }), error => ({ error }));
      const { accessToken, error } = await callback;
      if (scope !== generation) return snapshot;
      callbackHandled = true;
      callback = undefined;
      if (error) publish({ authError: error.message });
      if (accessToken) {
        sessionStorage.setItem(tokenKey, accessToken);
        token = accessToken;
        publish({ authRequired: false, authError: null });
      }
    }
    if (!token) return snapshot;
    async function poll() {
      try { await refresh(); }
      catch (error) {
        if (generation === scope) publish({ connectionError: error.message });
        throw error;
      } finally {
        if (generation === scope) timer = setTimeout(() => poll().catch(() => {}), 2000);
      }
    }
    await poll();
    return snapshot;
  }

  async function upload(files) {
    const scope = generation;
    const added = [];
    const rejected = [];
    for (let offset = 0; offset < files.length && scope === generation; offset += BATCH_SIZE) {
      const batch = files.slice(offset, offset + BATCH_SIZE);
      const valid = batch.filter(file => {
        if (file.name.length <= 255) return true;
        rejected.push(file.name + ': File name exceeds 255 characters.');
        return false;
      });
      if (!valid.length) continue;
      const result = await request('/v1/uploads', {
        method: 'POST', body: { files: valid.map(({ name, size }) => ({ name, size })) },
      });
      if (scope !== generation) break;
      for (const item of result.rejected) rejected.push(valid[item.index].name + ': ' + item.reason);
      const pending = [...result.uploads];
      await Promise.all(Array.from({ length: Math.min(4, pending.length) }, async () => {
        while (pending.length && scope === generation) {
          const item = pending.shift();
          const file = valid[item.index];
          transferring.add(item.file.id);
          requestId += 1;
          upsert(item.file);
          try {
            const saved = await transferUpload(item, file, '/v1/uploads/' + item.file.id + '/complete', scope);
            if (scope !== generation) return;
            transferring.delete(item.file.id);
            requestId += 1;
            upsert(saved);
            added.push(saved);
          } catch (error) {
            if (scope !== generation) return;
            transferring.delete(item.file.id);
            errors.set(item.file.id, error.message);
            requestId += 1;
            upsert(item.file);
            rejected.push(file.name + ': ' + error.message);
          }
        }
      }));
    }
    return { added, rejected };
  }

  return {
    isCloud: true, usesManagedSignIn: Boolean(managedLogin), load, upload, stop, getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async loadMore() {
      if (loadingOlder) return;
      const scope = generation;
      loadingOlder = true;
      pages += 1;
      try { await refresh(); }
      catch (error) {
        if (scope === generation) pages -= 1;
        throw error;
      } finally {
        if (scope === generation) loadingOlder = false;
      }
    },
    async searchLibrary({ query, type, tag, sort, cursor }) {
      const params = new URLSearchParams({ q: query, sort: sort.field, direction: sort.direction });
      if (type !== 'all') params.set('kind', type);
      if (tag !== 'all') params.set('tag', tag);
      if (cursor) params.set('cursor', cursor);
      const result = await request('/v1/library?' + params);
      return { ...result, files: result.files.map(showFile) };
    },
    async downloadFile(id) { return (await request('/v1/files/' + id + '/download')).url; },
    getMetrics() { return request('/v1/pipeline/metrics'); },
    getOrganizerBatches() { return request('/v1/batches'); },
    getOrganizerText(batchId, fileId) { return request(organizerFilePath(batchId, fileId) + '/text'); },
    updateOrganizerFile(batchId, fileId, action, body) {
      return request(organizerFilePath(batchId, fileId) + '/' + action, { method: 'POST', body });
    },
    async createOrganizerRevision(batchId, fileId, text) {
      const bytes = new Blob([text]);
      if (!bytes.size || bytes.size > 100000) throw new Error('Enter between 1 byte and 100 KB of UTF-8 text.');
      const upload = await request(organizerFilePath(batchId, fileId) + '/revisions', {
        method: 'POST', body: { size: bytes.size },
      });
      return transferUpload(upload, bytes, '/v1/uploads/' + upload.file.id + '/complete');
    },
    previewSelection(ids) { return request('/v1/selection-exports/preview', { method: 'POST', body: { ids } }); },
    buildSelection(ids, requestId) { return request('/v1/selection-exports', { method: 'POST', body: { ids, requestId } }); },
    selectionHistory() { return request('/v1/selection-exports'); },
    selectionJob(id) { return request('/v1/selection-exports/' + encodeURIComponent(id)); },
    getBatchExports(batchId) { return request('/v1/batches/' + encodeURIComponent(batchId) + '/exports'); },
    createBatchExport(batchId, body) {
      return request('/v1/batches/' + encodeURIComponent(batchId) + '/exports', { method: 'POST', body });
    },
    getBatchExport(batchId, exportId) {
      return request('/v1/batches/' + encodeURIComponent(batchId) + '/exports/' + encodeURIComponent(exportId));
    },
    saveBatchReview(batchId, body) {
      return request('/v1/batches/' + encodeURIComponent(batchId) + '/organizer/review', { method: 'PUT', body });
    },
    getBatchOrganizer(batchId) { return request('/v1/batches/' + encodeURIComponent(batchId) + '/organizer'); },
    async retry(id) {
      const scope = generation;
      const file = await request('/v1/files/' + id + '/retry', { method: 'POST' });
      if (scope !== generation) return;
      errors.delete(id);
      requestId += 1;
      upsert(file);
    },
    async getFile(id) { return request('/v1/files/' + id); },
    async verifyUpload(id) {
      const scope = generation;
      const file = await request('/v1/uploads/' + id + '/complete', { method: 'POST' });
      if (scope !== generation) return;
      errors.delete(id);
      requestId += 1;
      upsert(file);
    },
    async signIn(value) {
      if (managedLogin) {
        publish({ authError: null });
        await managedLogin.begin();
        return;
      }
      token = value.trim();
      if (!token) throw new Error('Enter your access token.');
      const candidate = token;
      try {
        await load();
        if (token === candidate) {
          sessionStorage.setItem(tokenKey, token);
          publish({ authRequired: false });
        }
      } catch (error) {
        if (token === candidate) clearSession();
        throw error;
      }
    },
    signOut() {
      clearSession();
      managedLogin?.signOut();
    },
  };
}
