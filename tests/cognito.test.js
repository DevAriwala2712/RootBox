import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createCloudApi } from '../src/api/cloud.js';

const appUrl = 'https://rootbox.example/';
const apiUrl = 'https://api.rootbox.example';
const loginUrl = 'https://login.example';
const clientId = 'example-client';
const cognito = { domain: loginUrl, clientId };

function workspace(t) {
  const storage = new Map();
  const requests = [];
  let redirect;
  let tokenResponse = { access_token: 'access-from-cognito', id_token: 'unused-id', refresh_token: 'unused-refresh' };
  const browser = {
    crypto,
    location: Object.assign(new URL(appUrl + '#/results'), { assign(value) { redirect = new URL(value); } }),
    history: { replaceState(_state, _title, value) { browser.location.href = value; } },
    sessionStorage: {
      getItem(key) { return storage.get(key) ?? null; },
      setItem(key, value) { storage.set(key, value); },
      removeItem(key) { storage.delete(key); },
    },
    async fetch(url, options) {
      requests.push({ url: String(url), options });
      if (String(url) === loginUrl + '/oauth2/token') return Response.json(tokenResponse);
      if (String(url) === apiUrl + '/v1/files?limit=100') return Response.json({ files: [], nextCursor: null });
      assert.fail('Unexpected request to ' + url);
    },
  };
  return {
    browser, requests, storage,
    get redirect() { return redirect; },
    setTokenResponse(value) { tokenResponse = value; },
    api(config) {
      const api = createCloudApi(apiUrl, { cognito: config, browser });
      t.after(() => api.stop());
      return api;
    },
  };
}

async function returnFromLogin(api, environment) {
  await api.signIn('');
  const state = environment.redirect.searchParams.get('state');
  environment.browser.location.href = appUrl + '?code=returned-code&state=' + state;
}

test('managed sign-in starts an authorization code request for the registered root callback', async t => {
  const env = workspace(t);
  const api = env.api(cognito);
  await api.signIn('');
  const authorize = env.redirect;
  assert.equal(authorize.origin + authorize.pathname, loginUrl + '/oauth2/authorize');
  assert.equal(authorize.searchParams.get('response_type'), 'code');
  assert.equal(authorize.searchParams.get('client_id'), clientId);
  assert.equal(authorize.searchParams.get('redirect_uri'), appUrl);
  assert.equal(authorize.searchParams.get('scope'), 'openid');
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  assert.match(authorize.searchParams.get('state'), /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(authorize.searchParams.get('state'), authorize.searchParams.get('code_challenge'));
});

test('the callback exchanges its code once with the matching PKCE verifier and restores the access token on reload', async t => {
  const env = workspace(t);
  const api = env.api(cognito);
  await returnFromLogin(api, env);
  await Promise.all([api.load(), api.load()]);
  assert.equal(env.browser.location.href, appUrl);
  assert.equal(env.requests.length, 2);
  const [exchange, files] = env.requests;
  assert.equal(exchange.url, loginUrl + '/oauth2/token');
  assert.equal(exchange.options.method, 'POST');
  const fields = new URLSearchParams(exchange.options.body);
  assert.equal(fields.get('grant_type'), 'authorization_code');
  assert.equal(fields.get('code'), 'returned-code');
  assert.equal(fields.get('client_id'), clientId);
  assert.equal(fields.get('redirect_uri'), appUrl);
  const verifier = fields.get('code_verifier');
  assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(env.redirect.searchParams.get('code_challenge'), createHash('sha256').update(verifier).digest('base64url'));
  assert.equal(files.options.headers.Authorization, 'Bearer access-from-cognito');
  assert.deepEqual([...env.storage.values()], ['access-from-cognito']);
  assert.equal(api.getSnapshot().authRequired, false);

  api.stop();
  await env.api(cognito).load();
  assert.equal(env.requests[2].options.headers.Authorization, 'Bearer access-from-cognito');
});

test('an unrecognized callback state is rejected before a token request', async t => {
  const env = workspace(t);
  const api = env.api(cognito);
  await api.signIn('');
  env.browser.location.href = appUrl + '?code=unexpected&state=mismatch&view=recent#/results';
  await api.load();
  assert.equal(env.requests.length, 0);
  assert.ok(api.getSnapshot().authError);
  assert.equal(api.getSnapshot().authRequired, true);
  assert.equal(env.browser.location.href, appUrl + '?view=recent#/results');
});

test('a token response without an access token leaves sign-in available', async t => {
  const env = workspace(t);
  const api = env.api(cognito);
  await returnFromLogin(api, env);
  env.setTokenResponse({ id_token: 'id-only' });
  await api.load();
  assert.equal(env.requests.length, 1);
  assert.ok(api.getSnapshot().authError);
  assert.equal(api.getSnapshot().authRequired, true);
  assert.equal(env.storage.size, 0);
  await api.signIn('');
  assert.equal(api.getSnapshot().authError, null);
});

test('managed sign-out clears the workspace session and redirects through Cognito', async t => {
  const env = workspace(t);
  const api = env.api(cognito);
  await returnFromLogin(api, env);
  await api.load();
  api.signOut();
  assert.equal(api.getSnapshot().authRequired, true);
  assert.equal(env.storage.size, 0);
  assert.equal(env.redirect.origin + env.redirect.pathname, loginUrl + '/logout');
  assert.equal(env.redirect.searchParams.get('client_id'), clientId);
  assert.equal(env.redirect.searchParams.get('logout_uri'), appUrl);
  await api.load();
  assert.equal(env.requests.length, 2);
});

test('local token sign-in still loads the workspace without a managed login redirect', async t => {
  const env = workspace(t);
  const api = env.api();
  await api.signIn(' dev-token ');
  assert.equal(env.requests[0].options.headers.Authorization, 'Bearer dev-token');
  assert.equal(api.getSnapshot().authRequired, false);
  api.signOut();
  assert.equal(api.getSnapshot().authRequired, true);
  assert.equal(env.redirect, undefined);
});
