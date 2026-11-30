import assert from 'node:assert/strict';
import test from 'node:test';
import { splitSearchHighlights } from '../src/api/search.js';

test('highlights the matching letters without changing the original text', () => {
  assert.deepEqual(splitSearchHighlights('A lovely Sleeper who sleeps.', 'sleep'), ['A lovely ', 'Sleep', 'er who ', 'sleep', 's.']);
});

test('treats punctuation literally and ignores a blank query', () => {
  assert.deepEqual(splitSearchHighlights('A C++ example. C is separate.', 'C++'), ['A ', 'C++', ' example. C is separate.']);
  assert.deepEqual(splitSearchHighlights('A sleeper.', '   '), ['A sleeper.']);
});

test('highlights multiple matching keywords regardless of query order', () => {
  for (const query of ['cat sleep', 'sleep CAT']) {
    assert.deepEqual(splitSearchHighlights('The cat is a lovely sleeper.', query),
      ['The ', 'cat', ' is a lovely ', 'sleep', 'er.']);
  }
});
