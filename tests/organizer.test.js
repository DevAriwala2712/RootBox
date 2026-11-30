import assert from 'node:assert/strict';
import test from 'node:test';
import { createCloudApi } from '../src/api/cloud.js';

test('the authenticated API discovers the organizer and loads an owned batch', async t => {
  const baseUrl = 'https://api.rootbox.example';
  const token = 'test-access';
  const batchId = 'a2b117f6-b93e-4b34-808d-2fcb0622d317';
  const batch = { batchId, files: [{ id: 'receipt', name: 'receipt.txt', status: 'done', folder: 'Finance' }] };
  const browser = {
    sessionStorage: { getItem: () => token, removeItem() {} },
    async fetch(url, { headers }) {
      assert.equal(headers.Authorization, 'Bearer ' + token);
      if (url === baseUrl + '/v1/files?limit=100') {
        return Response.json({ files: [], nextCursor: null, features: { organizer: true } });
      }
      assert.equal(url, baseUrl + '/v1/batches/' + batchId + '/organizer');
      return Response.json(batch);
    },
  };
  const api = createCloudApi(baseUrl, { browser });
  t.after(() => api.stop());

  assert.equal(api.getSnapshot().organizerEnabled, false);
  await api.load();
  assert.equal(api.getSnapshot().organizerEnabled, true);
  assert.deepEqual(await api.getBatchOrganizer(batchId), batch);

  api.signOut();
  assert.equal(api.getSnapshot().organizerEnabled, false);
});
