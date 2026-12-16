// Signing in with OAuth and PKCE, with no server: the addresses, the
// challenge, and the trade of the code for a token on the way back.
import { describe, expect, it } from 'vitest';
import { webcrypto } from 'node:crypto';
import {
  authorizeUrl, BEARER, challengeOf, endpointsOf, finishSignIn, providerFor, readConfig, renewSignIn, type SignInProvider,
} from '../src/signin.js';
import { Tokens } from '../src/tokens.js';

const GITLAB: SignInProvider = { origin: 'https://gitlab.com', type: 'gitlab', clientId: 'abc' };

function memory(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: key => map.get(key) ?? null, setItem: (key, value) => { map.set(key, value); },
    removeItem: key => { map.delete(key); }, clear: () => map.clear(), key: () => null, get length() { return map.size; },
  } as Storage;
}

/** A window as far as signing in looks at it. */
function fakeWindow(address: string, session = memory()) {
  const location = new URL(address);
  return {
    location: { get origin() { return location.origin; }, get pathname() { return location.pathname; }, get search() { return location.search; }, get href() { return location.href; } },
    history: { replaceState: (_: unknown, __: string, url: string) => { const next = new URL(url, location.href); location.href = next.href; } },
    sessionStorage: session,
    crypto: webcrypto,
  } as unknown as Window;
}

describe('the configuration', () => {
  it('keeps only providers it can use', () => {
    const config = readConfig({ signIn: [GITLAB, { origin: 'http://x', type: 'gitlab', clientId: 'a' }, { origin: 'https://github.com', type: 'github', clientId: 'a' }, { origin: 'https://e.test/', type: 'gitea' }] });
    expect(config.signIn).toEqual([GITLAB]);
    expect(readConfig(null)).toEqual({});
    expect(providerFor(config, 'https://GitLab.com')).toEqual(GITLAB);
  });

  it('knows each host\'s addresses', () => {
    expect(endpointsOf(GITLAB)).toEqual({ authorize: 'https://gitlab.com/oauth/authorize', token: 'https://gitlab.com/oauth/token', scope: 'read_api' });
    expect(endpointsOf({ origin: 'https://codeberg.org', type: 'gitea', clientId: 'a' }).token).toBe('https://codeberg.org/login/oauth/access_token');
    const azure = endpointsOf({ origin: 'https://dev.azure.com/org', type: 'azure', clientId: 'a', tenant: 't-1' });
    expect(azure.authorize).toBe('https://login.microsoftonline.com/t-1/oauth2/v2.0/authorize');
    expect(azure.scope).toBe('499b84ac-1321-427f-aa17-267ca6975798/vso.code offline_access');
  });
});

describe('PKCE', () => {
  it('makes the S256 challenge of RFC 7636', async () => {
    expect(await challengeOf({ crypto: webcrypto } as unknown as Window, 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'))
      .toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('asks the host with the challenge, never the verifier', () => {
    const url = new URL(authorizeUrl(GITLAB, 'https://viewer.test/view.html', 'st', 'ch'));
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'abc', redirect_uri: 'https://viewer.test/view.html', response_type: 'code', scope: 'read_api',
      state: 'st', code_challenge: 'ch', code_challenge_method: 'S256',
    });
  });
});

describe('coming back from the host', () => {
  const config = { signIn: [GITLAB] };
  const back = 'https://viewer.test/view.html?src=https%3A%2F%2Fgitlab.com%2Fg%2Fp%2F-%2Fblob%2Fmain%2Fa.md';

  it('trades the code for a token, keeps it as a bearer token, and goes back', async () => {
    const session = memory();
    session.setItem('docpresenter.signin', JSON.stringify({ state: 's1', verifier: 'v1', origin: 'https://gitlab.com', back }));
    const win = fakeWindow('https://viewer.test/view.html?code=c1&state=s1', session);
    const asked: { url: string; body: string }[] = [];
    const fetch = async (url: string, init?: RequestInit) => {
      asked.push({ url, body: String(init?.body) });
      return new Response(JSON.stringify({ access_token: 'tok', refresh_token: 'ref', expires_in: 7200 }), { status: 200 });
    };
    const tokens = new Tokens(session);
    const result = await finishSignIn(win, fetch, config, tokens);
    expect(result).toEqual({ kind: 'signed-in', origin: 'https://gitlab.com', back });
    expect(tokens.get('https://gitlab.com')).toBe(`${BEARER}tok`);
    expect(asked[0]?.url).toBe('https://gitlab.com/oauth/token');
    expect(Object.fromEntries(new URLSearchParams(asked[0]?.body))).toEqual({
      client_id: 'abc', grant_type: 'authorization_code', code: 'c1', redirect_uri: 'https://viewer.test/view.html', code_verifier: 'v1',
    });
    expect(win.location.href).toBe(back);
    expect(session.getItem('docpresenter.signin')).toBeNull();
  });

  it('refuses an answer to a sign-in it did not start', async () => {
    const session = memory();
    session.setItem('docpresenter.signin', JSON.stringify({ state: 's1', verifier: 'v1', origin: 'https://gitlab.com', back }));
    const win = fakeWindow('https://viewer.test/view.html?code=c1&state=forged', session);
    const result = await finishSignIn(win, async () => { throw new Error('must not ask'); }, config, new Tokens(session));
    expect(result).toMatchObject({ kind: 'failed', reason: 'state' });
  });

  it('says when the reader said no on the host', async () => {
    const session = memory();
    session.setItem('docpresenter.signin', JSON.stringify({ state: 's1', verifier: 'v1', origin: 'https://gitlab.com', back }));
    const win = fakeWindow('https://viewer.test/view.html?error=access_denied&state=s1', session);
    expect(await finishSignIn(win, fetch, config, new Tokens(session))).toMatchObject({ kind: 'failed', reason: 'denied' });
  });

  it('does nothing on an ordinary visit', async () => {
    const win = fakeWindow('https://viewer.test/view.html?src=x');
    expect(await finishSignIn(win, fetch, config, new Tokens(memory()))).toEqual({ kind: 'none' });
  });

  it('renews a token about to run out', async () => {
    const session = memory();
    const tokens = new Tokens(session);
    tokens.set('https://gitlab.com', `${BEARER}old`);
    session.setItem('docpresenter.signin.renew:https://gitlab.com', JSON.stringify({ refresh: 'ref', expires: Date.now() + 1000 }));
    const fetch = async () => new Response(JSON.stringify({ access_token: 'new', refresh_token: 'ref2', expires_in: 7200 }), { status: 200 });
    await renewSignIn(fakeWindow('https://viewer.test/view.html', session), fetch, config, tokens, 'https://gitlab.com');
    expect(tokens.get('https://gitlab.com')).toBe(`${BEARER}new`);
  });
});
