import assert from 'node:assert/strict';
import test from 'node:test';
import { applyReviewDecision, filterReviewFiles, visibleReadySelection } from '../src/api/organizerReview.js';

const files = [
  { id: 'receipt', name: 'Office Receipt.txt', status: 'done', folder: 'Finance' },
  { id: 'notes', name: 'Meeting Notes.txt', status: 'done', folder: 'Needs review' },
  { id: 'waiting', name: 'Old Receipt.txt', status: 'processing', folder: null },
];

test('file filters combine filename search with review state and manual destinations', () => {
  const decisions = { receipt: { included: true }, notes: { folder: 'Reports' } };
  assert.deepEqual(filterReviewFiles(files, decisions, 'receipt', 'included').map(file => file.id), ['receipt']);
  assert.deepEqual(filterReviewFiles(files, decisions, '', 'needs-folder'), []);
  assert.deepEqual(filterReviewFiles(files, {}, 'notes meeting', 'needs-folder').map(file => file.id), ['notes']);
  assert.deepEqual(filterReviewFiles(files, decisions, '  RECEIPT ', 'pending').map(file => file.id), ['waiting']);
  assert.deepEqual(filterReviewFiles(files, decisions, '', 'excluded').map(file => file.id), ['notes']);
});

test('selection ignores filtered and unprocessed files and detects partial selection', () => {
  const selected = new Set(['receipt', 'waiting', 'hidden']);
  const partial = visibleReadySelection(files, selected);
  assert.deepEqual(partial, { available: ['receipt', 'notes'], selected: ['receipt'], all: false, some: true });
  const full = visibleReadySelection(files.slice(0, 1), selected);
  assert.deepEqual(full, { available: ['receipt'], selected: ['receipt'], all: true, some: false });
  assert.deepEqual(visibleReadySelection([], selected), { available: [], selected: [], all: false, some: false });
});

test('bulk edits preserve independent file decisions and record explicit exclusions', () => {
  const review = { revision: 2, files: { receipt: { folder: 'Finance', included: true }, hidden: { included: true } } };
  const excluded = applyReviewDecision(review, ['receipt', 'notes'], { included: false });
  assert.deepEqual(excluded.files, {
    receipt: { folder: 'Finance', included: false },
    notes: { folder: null, included: false },
    hidden: { included: true },
  });
  const moved = applyReviewDecision(excluded, ['receipt'], { folder: 'Reports' });
  assert.deepEqual(moved.files.receipt, { folder: 'Reports', included: false });
  assert.equal(review.files.receipt.included, true);
  assert.equal(applyReviewDecision(moved, ['receipt'], { folder: 'Reports' }), moved);
});
