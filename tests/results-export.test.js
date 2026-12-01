import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('Results keeps search, filters and cross-batch ZIP review available together', async t => {
  const vite = await createServer({ server: { middlewareMode: true, ws: false } });
  t.after(() => vite.close());
  t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected network request'); });
  globalThis.window = { sessionStorage: { getItem: () => null } };
  t.after(() => { delete globalThis.window; });

  const { default: Results } = await vite.ssrLoadModule('/src/pages/Results.jsx');
  for (const organizerEnabled of [true, false]) {
    const snapshot = { files: [], organizerEnabled };
    const html = renderToStaticMarkup(createElement(Results, { snapshot, loading: false }));
    assert.match(html, /Search processed files/);
    assert.match(html, /Filter by file type/);
    assert.match(html, /Filter by tag/);
    assert.equal(html.includes('Review selection'), organizerEnabled, 'ZIP review follows account eligibility');
  }
});
