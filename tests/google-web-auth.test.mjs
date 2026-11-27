import test from 'node:test';
import assert from 'node:assert/strict';
import { createWebAuthIdentity } from '../extension/lib/google-web-auth.js';

const redirect = 'https://synthetic.chromiumapp.org/';
const scope = 'https://www.googleapis.com/auth/calendar.events.owned.readonly';

function setup(respond) {
  const values = {};
  const session = {
    async get(key) { return { [key]: values[key] }; },
    async set(update) { Object.assign(values, update); },
    async remove(key) { delete values[key]; },
  };
  const launches = [];
  let time = 1_000_000;
  const identity = {
    getRedirectURL: () => redirect,
    async launchWebAuthFlow(details) {
      launches.push(details);
      const url = new URL(details.url);
      return respond(url.searchParams, details);
    },
  };
  const auth = createWebAuthIdentity({ identity, clientId: '123-x.apps.googleusercontent.com', session, now: () => time });
  return { auth, launches, values, advance(ms) { time += ms; } };
}

const grant = (params) => `${redirect}#access_token=tok-${params.get('prompt') ?? 'interactive'}&expires_in=3600&scope=${encodeURIComponent(scope)}&state=${params.get('state')}`;

test('returns undefined in browsers without launchWebAuthFlow', () => {
  assert.equal(createWebAuthIdentity({ identity: {}, clientId: 'x', session: {} }), undefined);
});

test('interactive sign-in requests an implicit token for the redirect URL and caches it for silent use', async () => {
  const { auth, launches } = setup(grant);
  assert.deepEqual(await auth.getAuthToken({ interactive: true, scopes: [scope] }), { token: 'tok-interactive', grantedScopes: [scope] });
  const params = new URL(launches[0].url).searchParams;
  assert.equal(params.get('response_type'), 'token');
  assert.equal(params.get('redirect_uri'), redirect);
  assert.equal(params.get('client_id'), '123-x.apps.googleusercontent.com');
  assert.equal(params.get('prompt'), null);
  assert.equal(launches[0].interactive, true);
  assert.equal((await auth.getAuthToken({ interactive: false, scopes: [scope] })).token, 'tok-interactive');
  assert.equal(launches.length, 1);
});

test('silent renewal uses prompt=none once the cached token is near expiry or removed', async () => {
  const { auth, launches, advance } = setup(grant);
  await auth.getAuthToken({ interactive: true, scopes: [scope] });
  advance(3600_000 - 30_000);
  assert.equal((await auth.getAuthToken({ interactive: false, scopes: [scope] })).token, 'tok-none');
  assert.equal(launches[1].interactive, false);
  await auth.removeCachedAuthToken({ token: 'tok-none' });
  await auth.getAuthToken({ interactive: false, scopes: [scope] });
  assert.equal(launches.length, 3);
});

test('rejects a mismatched state, a Google error response and a foreign redirect', async () => {
  for (const respond of [
    (p) => `${redirect}#access_token=t&state=forged`,
    (p) => `${redirect}#error=interaction_required&state=${p.get('state')}`,
    (p) => `https://evil.example/#access_token=t&state=${p.get('state')}`,
  ]) {
    const { auth, values } = setup(respond);
    await assert.rejects(auth.getAuthToken({ interactive: false, scopes: [scope] }));
    assert.deepEqual(values, {});
  }
});
