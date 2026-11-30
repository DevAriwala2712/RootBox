const TRANSACTION_KEY = 'rootbox-cognito-transaction';
const isReturnRoute = hash => /^#\/organizer(?:\/[a-f0-9-]{36})?$/i.test(hash);

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function createCognitoAuth({ domain, clientId }, browser) {
  if (!domain || !clientId) throw new Error('Configure both the Cognito domain and app client.');
  const issuer = new URL(domain.includes('://') ? domain : 'https://' + domain);
  if (issuer.protocol !== 'https:' || issuer.username || issuer.password || issuer.pathname !== '/' || issuer.search || issuer.hash) {
    throw new Error('Use the HTTPS origin of the Cognito managed login domain.');
  }
  const { crypto, sessionStorage, location, history } = browser;
  const redirectUri = location.origin + '/';

  return {
    async begin() {
      const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
      const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
      const authorize = new URL('/oauth2/authorize', issuer);
      authorize.search = new URLSearchParams({
        client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid',
        state, code_challenge_method: 'S256', code_challenge: base64url(new Uint8Array(digest)),
      });
      const returnRoute = isReturnRoute(location.hash) ? location.hash : '';
      sessionStorage.setItem(TRANSACTION_KEY, JSON.stringify({ state, verifier, returnRoute }));
      location.assign(authorize.href);
    },
    async complete() {
      const url = new URL(location.href);
      const params = url.searchParams;
      if (!params.has('code') && !params.has('error')) return null;
      const code = params.get('code');
      const state = params.get('state');
      const failed = params.has('error');
      for (const key of ['code', 'state', 'error', 'error_description', 'error_uri']) params.delete(key);
      history.replaceState(history.state, '', url.href);

      const saved = sessionStorage.getItem(TRANSACTION_KEY);
      sessionStorage.removeItem(TRANSACTION_KEY);
      const transaction = JSON.parse(saved);
      if (!state || state !== transaction?.state || !transaction.verifier) {
        throw new Error('Sign-in could not be verified. Try again.');
      }
      if (failed || !code) throw new Error('Sign-in did not complete. Try again.');

      try {
        const response = await browser.fetch(new URL('/oauth2/token', issuer).href, {
          method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error',
          signal: AbortSignal.timeout(20000),
          body: new URLSearchParams({
            grant_type: 'authorization_code', client_id: clientId, redirect_uri: redirectUri,
            code, code_verifier: transaction.verifier,
          }),
        });
        if (response.ok) {
          const { access_token: accessToken } = await response.json();
          if (typeof accessToken === 'string' && accessToken) {
            if (isReturnRoute(transaction.returnRoute)) {
              url.hash = transaction.returnRoute;
              history.replaceState(history.state, '', url.href);
            }
            return accessToken;
          }
        }
      } catch {
        // Show the same recovery action for connection and response errors.
      }
      throw new Error('Sign-in could not be completed. Try again.');
    },
    signOut() {
      sessionStorage.removeItem(TRANSACTION_KEY);
      const logout = new URL('/logout', issuer);
      logout.search = new URLSearchParams({ client_id: clientId, logout_uri: redirectUri });
      location.assign(logout.href);
    },
  };
}
