// Signing in to a Git host from the page itself, with no server of ours:
// OAuth 2.0's authorization code flow with PKCE, as a public client.
//
// The reader presses "Sign in to GitLab", agrees on the host's own page, and
// comes back with a code that the page trades for a token — straight with the
// host, from the browser. No secret is involved (PKCE proves that the page
// that asked is the page that trades), so nothing has to sit on a server.
// What it needs is an application registered on the host, whose client id
// (public, not a secret) the page is told in `viewer.config.json` beside it.
//
// Which hosts this works for depends on their token endpoint answering a
// page from another origin (CORS): GitLab and Microsoft Entra ID (Azure
// DevOps) do for public clients, Gitea / Forgejo when the server allows it.
// GitHub's does not, and it wants a secret besides, so GitHub keeps the
// access token pasted in (design/web-viewer.md §10).
//
// The token is kept as any token is (tokens.ts: this tab only, sent to its
// origin only), marked as a bearer token so every host sends it the OAuth way.

import type { Fetch, HostType } from './hosts/index.js';
import { Tokens, type TokenStorage } from './tokens.js';

/** One host the page may sign in to, as viewer.config.json names it. */
export interface SignInProvider {
  /** Where its tokens are kept and sent: as the host's `origin` (an organisation's address on Azure DevOps). */
  readonly origin: string;
  readonly type: Exclude<HostType, 'github'>;
  /** The application's client id, registered on the host with this page as its redirect address. */
  readonly clientId: string;
  /** Entra ID's tenant, for Azure DevOps: the organisation's directory, or `organizations`. */
  readonly tenant?: string;
  /** Overrides, for a server that puts them elsewhere. */
  readonly authorizeUrl?: string;
  readonly tokenUrl?: string;
  readonly scope?: string;
}

/** What the page is told beside it. Everything is optional: no file, no sign-in. */
export interface ViewerConfig {
  readonly signIn?: readonly SignInProvider[];
}

/** Azure DevOps, as Entra ID names it: a token for it is asked by this resource id. */
const AZURE_DEVOPS = '499b84ac-1321-427f-aa17-267ca6975798';

/** The addresses and scope a provider signs in with. */
export function endpointsOf(provider: SignInProvider): { authorize: string; token: string; scope: string } {
  const origin = provider.origin.replace(/\/+$/, '');
  const fixed = (() => {
    switch (provider.type) {
      case 'gitlab':
        return { authorize: `${origin}/oauth/authorize`, token: `${origin}/oauth/token`, scope: 'read_api' };
      case 'gitea':
        return { authorize: `${origin}/login/oauth/authorize`, token: `${origin}/login/oauth/access_token`, scope: 'read:repository' };
      case 'azure': {
        const tenant = encodeURIComponent(provider.tenant ?? 'organizations');
        const login = `https://login.microsoftonline.com/${tenant}/oauth2/v2.0`;
        return { authorize: `${login}/authorize`, token: `${login}/token`, scope: `${AZURE_DEVOPS}/vso.code offline_access` };
      }
    }
  })();
  return {
    authorize: provider.authorizeUrl ?? fixed.authorize,
    token: provider.tokenUrl ?? fixed.token,
    scope: provider.scope ?? fixed.scope,
  };
}

/** Reads viewer.config.json, keeping only providers it can use. Bad or missing reads as none. */
export function readConfig(value: unknown): ViewerConfig {
  const signIn = (value as { signIn?: unknown } | null)?.signIn;
  if (!Array.isArray(signIn)) return {};
  return {
    signIn: signIn.filter((one): one is SignInProvider => {
      const provider = one as Partial<SignInProvider> | null;
      return typeof provider?.origin === 'string' && provider.origin.startsWith('https://')
        && typeof provider.clientId === 'string' && provider.clientId !== ''
        && (provider.type === 'gitlab' || provider.type === 'gitea' || provider.type === 'azure');
    }).map(provider => ({ ...provider, origin: provider.origin.replace(/\/+$/, '') })),
  };
}

/** The provider for a host's origin, if the page may sign in to it. */
export function providerFor(config: ViewerConfig, origin: string): SignInProvider | undefined {
  return config.signIn?.find(provider => provider.origin.toLowerCase() === origin.toLowerCase());
}

/** A token marked as one OAuth gave: the hosts send it as `Authorization: Bearer`. */
export const BEARER = 'bearer:';

/** What a sign-in that is under way remembers across the trip to the host. */
interface Pending {
  readonly state: string;
  readonly verifier: string;
  readonly origin: string;
  /** The page's own address to come back to: what the reader was opening. */
  readonly back: string;
}

/** What a sign-in keeps beside the token, to renew it. */
interface Renewal {
  readonly refresh: string;
  /** Milliseconds since the epoch. */
  readonly expires: number;
}

const PENDING_KEY = 'docpresenter.signin';
const RENEWAL_PREFIX = 'docpresenter.signin.renew:';

/** The address the host sends the reader back to: this page, with no query. */
export function redirectUri(win: Window): string {
  return `${win.location.origin}${win.location.pathname}`;
}

/** Random bytes as base64url, for a verifier or a state. */
function randomWord(win: Window, bytes = 32): string {
  return base64Url(win.crypto.getRandomValues(new Uint8Array(bytes)));
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** PKCE's S256 challenge for a verifier. */
export async function challengeOf(win: Pick<Window, 'crypto'>, verifier: string): Promise<string> {
  const digest = await win.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

/** The host's page the reader is sent to, to agree. */
export function authorizeUrl(provider: SignInProvider, redirect: string, state: string, challenge: string): string {
  const { authorize, scope } = endpointsOf(provider);
  const url = new URL(authorize);
  url.search = new URLSearchParams({
    client_id: provider.clientId, redirect_uri: redirect, response_type: 'code', scope, state,
    code_challenge: challenge, code_challenge_method: 'S256',
  }).toString();
  return url.toString();
}

/**
 * Sends the reader to the host to sign in. They come back to this page with a
 * code, which `finishSignIn` trades for a token, and then to `back`.
 */
export async function beginSignIn(win: Window, provider: SignInProvider, back: string): Promise<void> {
  const verifier = randomWord(win, 48);
  const state = randomWord(win, 16);
  const pending: Pending = { state, verifier, origin: provider.origin, back };
  win.sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  win.location.assign(authorizeUrl(provider, redirectUri(win), state, await challengeOf(win, verifier)));
}

/** How a return from the host ended. */
export type SignInResult =
  | { readonly kind: 'none' }
  | { readonly kind: 'signed-in'; readonly origin: string; readonly back: string }
  | { readonly kind: 'failed'; readonly reason: 'state' | 'denied' | 'token'; readonly message: string; readonly back?: string };

/**
 * When the page was opened by the host sending the reader back (`?code=` and
 * `?state=`), trades the code for a token and keeps it. The address is put
 * back as it was before the trip, so a reload does not trade the code again.
 */
export async function finishSignIn(win: Window, fetch: Fetch, config: ViewerConfig, tokens: Tokens): Promise<SignInResult> {
  const query = new URLSearchParams(win.location.search);
  const code = query.get('code');
  const state = query.get('state');
  const error = query.get('error');
  if ((code === null && error === null) || state === null) return { kind: 'none' };
  let pending: Pending | undefined;
  try {
    pending = JSON.parse(win.sessionStorage.getItem(PENDING_KEY) ?? 'null') as Pending | undefined;
  } catch {
    pending = undefined;
  }
  win.sessionStorage.removeItem(PENDING_KEY);
  const back = pending?.back ?? redirectUri(win);
  win.history.replaceState(null, '', back);
  if (!pending || pending.state !== state) return { kind: 'failed', reason: 'state', message: '', back };
  if (error !== null || code === null) {
    return { kind: 'failed', reason: 'denied', message: query.get('error_description') ?? error ?? '', back };
  }
  const provider = providerFor(config, pending.origin);
  if (!provider) return { kind: 'failed', reason: 'token', message: pending.origin, back };
  try {
    const answer = await tokenRequest(fetch, provider, {
      grant_type: 'authorization_code', code, redirect_uri: redirectUri(win), code_verifier: pending.verifier,
    });
    keep(win.sessionStorage, tokens, provider.origin, answer);
    return { kind: 'signed-in', origin: provider.origin, back };
  } catch (failure) {
    return { kind: 'failed', reason: 'token', message: failure instanceof Error ? failure.message : String(failure), back };
  }
}

interface TokenAnswer {
  readonly access_token: string;
  readonly refresh_token?: string;
  readonly expires_in?: number;
}

async function tokenRequest(fetch: Fetch, provider: SignInProvider, fields: Record<string, string>): Promise<TokenAnswer> {
  const { token, scope } = endpointsOf(provider);
  const response = await fetch(token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ client_id: provider.clientId, ...(provider.type === 'azure' ? { scope } : {}), ...fields }).toString(),
  });
  const body = await response.json().catch(() => ({})) as Partial<TokenAnswer> & { error?: string; error_description?: string };
  if (!response.ok || typeof body.access_token !== 'string') {
    throw new Error(body.error_description ?? body.error ?? `HTTP ${response.status}`);
  }
  return body as TokenAnswer;
}

function keep(storage: TokenStorage, tokens: Tokens, origin: string, answer: TokenAnswer): void {
  tokens.set(origin, `${BEARER}${answer.access_token}`);
  if (answer.refresh_token) {
    const renewal: Renewal = { refresh: answer.refresh_token, expires: Date.now() + (answer.expires_in ?? 3600) * 1000 };
    try { storage.setItem(RENEWAL_PREFIX + origin, JSON.stringify(renewal)); } catch { /* used until it expires */ }
  }
}

/**
 * Renews a signed-in token that is about to expire, with the refresh token
 * the host gave. Does nothing for a pasted token or one with time left.
 * A renewal that fails leaves the old token: the host then says it needs one.
 */
export async function renewSignIn(win: Window, fetch: Fetch, config: ViewerConfig, tokens: Tokens, origin: string): Promise<void> {
  const provider = providerFor(config, origin);
  if (!provider || !tokens.get(origin)?.startsWith(BEARER)) return;
  let renewal: Renewal | undefined;
  try {
    renewal = JSON.parse(win.sessionStorage.getItem(RENEWAL_PREFIX + origin) ?? 'null') as Renewal | undefined;
  } catch {
    renewal = undefined;
  }
  if (!renewal || renewal.expires - Date.now() > 60_000) return;
  try {
    keep(win.sessionStorage, tokens, origin, await tokenRequest(fetch, provider, { grant_type: 'refresh_token', refresh_token: renewal.refresh }));
  } catch {
    // Kept as it is; the host's refusal brings the sign-in back.
  }
}

/** Forgets what a sign-in kept beside the token (the token itself goes with Tokens.forget). */
export function forgetSignIn(win: Window, origin: string): void {
  try { win.sessionStorage.removeItem(RENEWAL_PREFIX + origin); } catch { /* nothing kept */ }
}
