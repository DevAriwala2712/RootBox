import test from 'node:test';
import assert from 'node:assert/strict';
import { createPipeline } from '../src/api/mockPipeline.js';
import { filterFiles, describeFile, prepareUpload } from '../src/api/model.js';

function time() {
  let now = 10000;
  let nextId = 0;
  const pending = new Map();
  return {
    clock: () => now,
    schedule: (fn, delay) => { const id = ++nextId; pending.set(id, { fn, at: now + delay }); return id; },
    cancel: id => pending.delete(id),
    advance(ms) { const end = now + ms; let next;
      while ((next = [...pending.entries()].filter(([, task]) => task.at <= end).sort((a,b) => a[1].at - b[1].at)[0])) {
        now = next[1].at; pending.delete(next[0]); next[1].fn();
      }
      now = end;
    },
  };
}
const file = (name = 'invoice.pdf', extra = {}) => ({ name, size: 2048, type: 'application/pdf', ...extra });

test('enqueued files move through processing and complete with classified metadata', () => {
  const timer = time(); const store = createPipeline({ ...timer, seed: false });
  store.enqueue([file()]); store.start();
  assert.equal(store.getSnapshot().files[0].status, 'queued');
  timer.advance(600);
  assert.equal(store.getSnapshot().files[0].status, 'processing');
  timer.advance(12000);
  const result = store.getSnapshot().files[0];
  assert.equal(result.status, 'done'); assert.ok(result.tags.includes('finance'));
  assert.equal(store.getSnapshot().metrics.queueDepth, 0);
  assert.ok(store.getSnapshot().metrics.throughput > 0);
  store.stop();
});
test('burst backlog scales workers and eventually returns to idle capacity', () => {
  const timer = time(); const store = createPipeline({ ...timer, seed: false });
  store.enqueue(Array.from({length: 40}, () => file())); store.start(); timer.advance(600);
  assert.ok(store.getSnapshot().metrics.workerCount > 1);
  timer.advance(120000);
  assert.equal(store.getSnapshot().files.filter(f => f.status === 'done').length, 40);
  assert.equal(store.getSnapshot().metrics.workerCount, 1); store.stop();
});
test('pause preserves jobs and prevents progress until resumed', () => {
  const timer = time(); const store = createPipeline({ ...timer, seed: false });
  store.enqueue([file()]); store.start(); store.setPaused(true); timer.advance(20000);
  assert.equal(store.getSnapshot().files[0].status, 'queued');
  store.setPaused(false); timer.advance(12000);
  assert.equal(store.getSnapshot().files[0].status, 'done'); store.stop();
});
test('transient demo failures retry successfully with a new attempt', () => {
  const timer = time(); const store = createPipeline({ ...timer, seed: false });
  store.enqueue([file('damaged.pdf', { failOnce: true })]); store.start(); timer.advance(12000);
  const failed = store.getSnapshot().files[0]; assert.equal(failed.status, 'failed');
  store.retry(failed.id); timer.advance(12000);
  assert.equal(store.getSnapshot().files[0].status, 'done');
  assert.equal(store.getSnapshot().files[0].attempts, 2); store.stop();
});
test('autoscaling off retains a single worker during a burst', () => {
  const timer = time(); const store = createPipeline({ ...timer, seed: false });
  store.setAutoscale(false); store.enqueue(Array.from({ length: 30 }, () => file()));
  store.start(); timer.advance(1200); assert.equal(store.getSnapshot().metrics.workerCount, 1); store.stop();
});
test('search combines extracted text, type and tag filters', () => {
  const files = [
    { id: 'a', name: 'report.pdf', type: 'PDF', tags: ['finance'], text: 'Quarterly procurement forecast', status: 'done' },
    { id: 'b', name: 'forecast.csv', type: 'CSV', tags: ['finance'], text: '', status: 'done' },
    { id: 'c', name: 'notes.pdf', type: 'PDF', tags: ['research'], text: 'forecast', status: 'done' },
  ];
  assert.deepEqual(filterFiles(files, { query: 'PROCUREMENT', type: 'PDF', tag: 'finance' }).map(f=>f.id), ['a']);
  assert.equal(filterFiles(files, { query: 'missing' }).length, 0);
});
test('uploads reject oversized files without discarding valid neighbors', async () => {
  const result = await prepareUpload([file(), file('huge.zip', { size: 101 * 1024 * 1024 })]);
  assert.equal(result.accepted.length, 1); assert.equal(result.rejected.length, 1);
  assert.match(result.rejected[0], /huge.zip/);
});
test('text uploads are searchable by content and zero-byte files fail visibly', async () => {
  const result = await prepareUpload([file('notes.txt', { type: 'text/plain', text: async () => 'supply chain review' })]);
  assert.equal(result.accepted[0].text, 'supply chain review');
  assert.equal(describeFile('archive.tar.gz').type, 'Archive');
  const timer = time(); const store = createPipeline({ ...timer, seed: false });
  store.enqueue([file('empty.txt', { size: 0 })]); store.start(); timer.advance(12000);
  assert.equal(store.getSnapshot().files[0].status, 'failed');
  assert.match(store.getSnapshot().files[0].error, /empty/i); store.stop();
});

test('previously published snapshots do not change after enqueue or settings updates', () => {
  const timer = time(); const store = createPipeline({ ...timer, seed: false });
  const before = store.getSnapshot(); store.enqueue([file()]);
  assert.equal(before.files.length, 0);
  const queued = store.getSnapshot(); store.setPaused(true);
  assert.equal(queued.paused, false); assert.equal(queued.events.length, 1);
});
test('pausing in-flight work preserves progress when timer callbacks are delayed', () => {
  let now = 0; let pending;
  const store = createPipeline({ seed: false, clock: () => now, schedule: fn => { pending = fn; return 1; }, cancel: () => {} });
  store.enqueue([file()]); store.start(); now = 600; pending(); now = 1200; pending();
  const progress = store.getSnapshot().files[0].progress;
  store.setPaused(true); now = 61200; pending(); store.setPaused(false); now = 61800; pending();
  assert.equal(store.getSnapshot().files[0].status, 'processing');
  assert.ok(store.getSnapshot().files[0].progress < progress + 40); store.stop();
});
test('search includes text beyond the preview limit in a supported upload', async () => {
  const { accepted } = await prepareUpload([file('long.txt', { size: 200010, type: 'text/plain', text: async () => 'x'.repeat(150000) + ' unique-forecast' })]);
  const data = { ...accepted[0], type: 'Text', tags: ['general'], status: 'done' };
  assert.equal(filterFiles([data], { query: 'unique-forecast' }).length, 1);
});

test('completed and failed jobs leave visible events in the shared activity log', () => {
  const timer = time(); const store = createPipeline({ ...timer, seed: false });
  store.enqueue([file('success.pdf'), file('failure.pdf', { failOnce: true })]);
  store.start(); timer.advance(15000);
  assert.ok(store.getSnapshot().events.some(event => event.kind === 'complete' && event.message.includes('success.pdf')));
  assert.ok(store.getSnapshot().events.some(event => event.kind === 'failure' && event.message.includes('failure.pdf')));
  store.stop();
});
