import { describeFile, demoFiles } from './model.js';

/** In-memory simulation. Owns timers, immutable snapshots, queue and measured metrics. */
export function createPipeline({ clock = Date.now, schedule = setTimeout, cancel = clearTimeout, seed = true } = {}) {
  const listeners = new Set();
  let serial = 0; let timer = null; let running = false; let pausedAt = null;
  let completed = []; let waits = []; let workerCount = 1; let lastWorkers = 1;
  let snapshot = { files: [], paused: false, autoscale: true, history: [], events: [], metrics: { queueDepth: 0, processing: 0, workerCount: 1, throughput: 0, averageWait: 0 }, updatedAt: clock() };

  function event(message, kind = 'info') {
    snapshot = { ...snapshot, events: [{ id: ++serial, time: clock(), message, kind }, ...snapshot.events].slice(0, 80) };
  }
  function publish(sample = false) {
    const now = clock();
    completed = completed.filter(at => now - at < 60000);
    const queueDepth = snapshot.files.filter(f => f.status === 'queued').length;
    const processing = snapshot.files.filter(f => f.status === 'processing').length;
    const metrics = { queueDepth, processing, workerCount, throughput: completed.length, averageWait: waits.length ? waits.reduce((a, b) => a + b, 0) / waits.length / 1000 : 0 };
    let history = snapshot.history;
    if (sample) history = [...history, { time: now, ...metrics }].filter(point => now - point.time <= 10 * 60000).slice(-1000);
    snapshot = { ...snapshot, files: [...snapshot.files], events: [...snapshot.events], metrics, history, updatedAt: now };
    listeners.forEach(listener => listener());
  }
  function enqueue(files) {
    const now = clock();
    const added = files.map(file => ({ ...file, ...describeFile(file.name), id: `file-${++serial}`, uploadedAt: now, queuedAt: now, status: 'queued', progress: 0, attempts: 1, error: null, text: file.text || '' }));
    snapshot = { ...snapshot, files: [...added, ...snapshot.files] };
    if (added.length) event(`${added.length} ${added.length === 1 ? 'file' : 'files'} accepted into the queue`);
    publish(); return added;
  }
  function tick() {
    if (!running) return;
    const now = clock();
    if (!snapshot.paused) {
      const updatedFiles = snapshot.files.map(file => {
        if (file.status !== 'processing') return file;
        const progress = Math.min(100, Math.round((now - file.startedAt) / file.duration * 100));
        if (progress < 100) return { ...file, progress };
        if (file.size === 0 || (file.failOnce && file.attempts === 1)) {
          event(`Processing failed: ${file.name}`, 'failure');
          return { ...file, progress: 100, status: 'failed', error: file.size === 0 ? 'The file is empty. Upload a file with content.' : 'Worker connection interrupted. Retry to requeue this file.' };
        }
        completed.push(now); event(`Classified ${file.name}`, 'complete');
        return { ...file, progress: 100, status: 'done', completedAt: now };
      });
      snapshot = { ...snapshot, files: updatedFiles };
      const queue = snapshot.files.filter(f => f.status === 'queued').sort((a, b) => a.queuedAt - b.queuedAt || Number(a.id.split('-')[1]) - Number(b.id.split('-')[1]));
      const busy = snapshot.files.filter(f => f.status === 'processing').length;
      const target = snapshot.autoscale ? Math.min(8, Math.max(1, Math.ceil((queue.length + busy) / 6))) : 1;
      workerCount = Math.max(target, busy);
      if (workerCount !== lastWorkers) { event(`Worker capacity changed from ${lastWorkers} to ${workerCount}`); lastWorkers = workerCount; }
      const ids = new Set(queue.slice(0, Math.max(0, workerCount - busy)).map(f => f.id));
      snapshot = { ...snapshot, files: snapshot.files.map(file => {
        if (!ids.has(file.id)) return file;
        waits.push(now - file.queuedAt); waits = waits.slice(-300);
        return { ...file, status: 'processing', startedAt: now, duration: 1800 + (Number(file.id.split('-')[1]) % 5) * 600 };
      }) };
    }
    publish(true); timer = schedule(tick, 600);
  }
  if (seed) {
    const now = clock();
    enqueue(demoFiles(18));
    snapshot = { ...snapshot, files: snapshot.files.map((f, index) => index < 14 ? { ...f, status: 'done', progress: 100, uploadedAt: now - (18 - index) * 74000, completedAt: now - (14 - index) * 48000 } : f) };
    snapshot = { ...snapshot, files: snapshot.files.map((f, i) => i === 14 ? { ...f, status: 'failed', failOnce: true, error: 'Worker connection interrupted. Retry to requeue this file.' } : f) };
    event('Demo workspace initialized. Local simulation is ready.');
    publish(true);
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    start() { if (!running) { running = true; timer = schedule(tick, 600); } },
    stop() { running = false; if (timer !== null) cancel(timer); timer = null; },
    enqueue,
    retry(id) {
      const file = snapshot.files.find(f => f.id === id && f.status === 'failed');
      if (!file) return;
      snapshot = { ...snapshot, files: snapshot.files.map(f => f.id === id ? { ...f, status: 'queued', queuedAt: clock(), progress: 0, error: null, attempts: f.attempts + 1 } : f) };
      event(`Requeued ${file.name}`); publish();
    },
    setPaused(paused) {
      if (paused === snapshot.paused) return;
      const now = clock();
      if (paused) pausedAt = now;
      else {
        const pauseDuration = now - pausedAt;
        snapshot = { ...snapshot, files: snapshot.files.map(f => f.status === 'processing' ? { ...f, startedAt: f.startedAt + pauseDuration } : f) };
        pausedAt = null;
      }
      snapshot = { ...snapshot, paused };
      event(paused ? 'Processing paused' : 'Processing resumed'); publish();
    },
    setAutoscale(autoscale) { snapshot = { ...snapshot, autoscale }; event(autoscale ? 'Autoscaling enabled' : 'Autoscaling disabled'); publish(); },
  };
}
