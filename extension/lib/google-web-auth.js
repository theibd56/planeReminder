const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const SESSION_KEY = 'googleAccessToken';
const EXPIRY_MARGIN_MS = 60_000;
const DEFAULT_LIFETIME_S = 3600;
const NON_INTERACTIVE_TIMEOUT_MS = 10_000;

/**
 * Build a Chrome Identity–compatible token provider on top of launchWebAuthFlow, which works in
 * Chrome, Edge and Yandex Browser (unlike getAuthToken, which is Chrome-only).
 * Uses Google's OAuth implicit flow with a "Web application" client whose authorized redirect URI is
 * `identity.getRedirectURL()` (https://<extension-id>.chromiumapp.org/). The access token is kept only in
 * session storage until shortly before it expires; silent renewal uses `prompt=none`.
 * @param {{identity?: chrome.identity, clientId?: string, session: chrome.storage.StorageArea, now?: () => number}} options Dependencies.
 * @returns {{getAuthToken: Function, removeCachedAuthToken: Function, clearAllCachedAuthTokens: Function}|undefined}
 *   The provider, or undefined when the browser lacks launchWebAuthFlow.
 */
export function createWebAuthIdentity({ identity, clientId, session, now = Date.now }) {
  if (typeof identity?.launchWebAuthFlow !== 'function' || typeof identity?.getRedirectURL !== 'function') return undefined;

  /** @returns {Promise<object|undefined>} Stored token record regardless of expiry. */
  async function readStored() {
    return (await session.get(SESSION_KEY))[SESSION_KEY];
  }

  /**
   * Return a cached token for silent requests, or run the Google authorization page.
   * @param {{interactive: boolean, scopes: string[]}} details Same shape as chrome.identity.getAuthToken.
   * @returns {Promise<{token: string, grantedScopes: string[]}>} Access token and the scopes Google granted.
   * @throws {Error} When Google denies access, needs interaction during a silent request, or answers unexpectedly.
   */
  async function getAuthToken({ interactive, scopes }) {
    if (!interactive) {
      const cached = await readStored();
      if (cached?.expiresAt > now() + EXPIRY_MARGIN_MS) return { token: cached.token, grantedScopes: cached.scopes };
    }
    const redirectUri = identity.getRedirectURL();
    const state = crypto.randomUUID();
    const url = new URL(AUTH_URL);
    url.search = new URLSearchParams({
      client_id: clientId, response_type: 'token', redirect_uri: redirectUri, scope: scopes.join(' '), state,
      ...(interactive ? {} : { prompt: 'none' }),
    });
    const responseUrl = await identity.launchWebAuthFlow({
      url: url.href, interactive,
      ...(interactive ? {} : { abortOnLoadForNonInteractive: false, timeoutMsForNonInteractive: NON_INTERACTIVE_TIMEOUT_MS }),
    });
    if (typeof responseUrl !== 'string' || !responseUrl.startsWith(redirectUri)) throw new Error('google-calendar-auth');
    const params = new URLSearchParams(new URL(responseUrl).hash.slice(1));
    const token = params.get('access_token');
    if (params.get('state') !== state || !token) throw new Error('google-calendar-auth');
    const grantedScopes = (params.get('scope') ?? scopes.join(' ')).split(' ').filter(Boolean);
    const lifetime = Number(params.get('expires_in')) || DEFAULT_LIFETIME_S;
    await session.set({ [SESSION_KEY]: { token, scopes: grantedScopes, expiresAt: now() + lifetime * 1000 } });
    return { token, grantedScopes };
  }

  /**
   * Forget a token that Google rejected.
   * @param {{token: string}} details Token to drop.
   * @returns {Promise<void>}
   */
  async function removeCachedAuthToken({ token }) {
    if ((await readStored())?.token === token) await session.remove(SESSION_KEY);
  }

  /** @returns {Promise<void>} Drops any cached token. */
  async function clearAllCachedAuthTokens() {
    await session.remove(SESSION_KEY);
  }

  return { getAuthToken, removeCachedAuthToken, clearAllCachedAuthTokens };
}
