// @vitest-environment happy-dom
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    PKCE_KEYS,
    base64UrlEncode,
    codeChallenge,
    discoverPaths,
    exchangeCode,
    startAuthorization,
    tokenClaims,
    tokenExpirySeconds,
    tokenScopes,
    validateState,
} from '../src/sdk/oidc-pkce';

const b64url = (o: unknown) => base64UrlEncode(new TextEncoder().encode(JSON.stringify(o)));
const jwt = (claims: unknown) => `${b64url({ alg: 'RS256' })}.${b64url(claims)}.sig`;

beforeEach(() => sessionStorage.clear());

const noDiscovery = vi.fn(async () => new Response('', { status: 404 })) as unknown as typeof fetch;
const KC = 'https://id.test/realms/tripart';
const keycloakDoc = vi.fn(async () => new Response(JSON.stringify({
    authorization_endpoint: `${KC}/protocol/openid-connect/auth`,
    token_endpoint: `${KC}/protocol/openid-connect/token`,
}))) as unknown as typeof fetch;

describe('discovery', () => {
    it("uses the endpoints the issuer's document lists", async () => {
        expect(await discoverPaths(KC, keycloakDoc)).toEqual({
            authorizePath: '/protocol/openid-connect/auth', tokenPath: '/protocol/openid-connect/token',
        });
        expect((keycloakDoc as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0])
            .toBe(`${KC}/.well-known/openid-configuration`);
    });

    it("falls back to Okta's paths when the document is unreadable or names another host", async () => {
        const okta = { authorizePath: '/v1/authorize', tokenPath: '/v1/token' };
        expect(await discoverPaths(KC, noDiscovery)).toEqual(okta);
        expect(await discoverPaths(KC, (async () => { throw new Error('offline'); }) as unknown as typeof fetch)).toEqual(okta);
        const foreign = (async () => new Response(JSON.stringify({
            authorization_endpoint: 'https://evil.test/auth', token_endpoint: `${KC}/protocol/openid-connect/token`,
        }))) as unknown as typeof fetch;
        expect(await discoverPaths(KC, foreign)).toEqual(okta);
        const prefix = (async () => new Response(JSON.stringify({
            authorization_endpoint: `${KC}-other/auth`, token_endpoint: `${KC}-other/token`,
        }))) as unknown as typeof fetch;
        expect(await discoverPaths(KC, prefix)).toEqual(okta);
    });

    it('startAuthorization sends Keycloak sign-ins to its authorize endpoint and keeps the token path', async () => {
        const url = new URL(await startAuthorization({
            issuer: KC, clientId: 'escrow-portal', scope: 'openid', redirectUri: 'https://app.test/callback', fetchImpl: keycloakDoc,
        }));
        expect(url.origin + url.pathname).toBe(`${KC}/protocol/openid-connect/auth`);
        expect(sessionStorage.getItem(PKCE_KEYS.tokenPath)).toBe('/protocol/openid-connect/token');
    });

    it('a path the caller passes skips discovery', async () => {
        const fetchImpl = vi.fn() as unknown as typeof fetch;
        const url = new URL(await startAuthorization({
            issuer: KC, clientId: 'c', scope: 'openid', redirectUri: 'r:/', authorizePath: '/a', tokenPath: '/t', fetchImpl,
        }));
        expect(url.pathname).toBe('/realms/tripart/a');
        expect(sessionStorage.getItem(PKCE_KEYS.tokenPath)).toBe('/t');
        expect(fetchImpl).not.toHaveBeenCalled();
    });
});

describe('PKCE', () => {
    it('S256 is base64url(SHA-256(verifier)), as the issuer computes it', async () => {
        for (const v of ['dBjftJeZ4CVP-mJ92K9xmW8nQVWRXdG6Sx0QQ1A6bOU', 'verifier-1', 'x'.repeat(128)]) {
            expect(await codeChallenge(v)).toBe(createHash('sha256').update(v).digest('base64url'));
        }
    });

    it('startAuthorization stores verifier, state, issuer and client and builds the authorize URL', async () => {
        const url = new URL(await startAuthorization({
            issuer: 'http://localhost:8095', clientId: 'operator-console-dev', scope: 'openid platform:admin',
            redirectUri: 'http://localhost:4323/callback', extra: { login_hint: 'op@platform.devlocal' },
            fetchImpl: noDiscovery,
        }));
        expect(url.origin + url.pathname).toBe('http://localhost:8095/v1/authorize');
        const p = url.searchParams;
        expect(p.get('response_type')).toBe('code');
        expect(p.get('client_id')).toBe('operator-console-dev');
        expect(p.get('scope')).toBe('openid platform:admin');
        expect(p.get('login_hint')).toBe('op@platform.devlocal');
        expect(p.get('code_challenge_method')).toBe('S256');
        expect(p.get('state')).toBe(sessionStorage.getItem(PKCE_KEYS.state));
        expect(p.get('code_challenge')).toBe(await codeChallenge(sessionStorage.getItem(PKCE_KEYS.verifier)!));
        expect(sessionStorage.getItem(PKCE_KEYS.issuer)).toBe('http://localhost:8095');
        expect(sessionStorage.getItem(PKCE_KEYS.clientId)).toBe('operator-console-dev');
    });

    it('validateState is one use and refuses a mismatch or nothing', () => {
        sessionStorage.setItem(PKCE_KEYS.state, 's1');
        expect(validateState('s1')).toBe(true);
        expect(validateState('s1')).toBe(false);
        sessionStorage.setItem(PKCE_KEYS.state, 's2');
        expect(validateState('forged')).toBe(false);
        expect(sessionStorage.getItem(PKCE_KEYS.state)).toBeNull();
        expect(validateState(null)).toBe(false);
    });
});

describe('exchangeCode', () => {
    const stash = () => {
        sessionStorage.setItem(PKCE_KEYS.verifier, 'v1');
        sessionStorage.setItem(PKCE_KEYS.issuer, 'http://issuer.test');
        sessionStorage.setItem(PKCE_KEYS.clientId, 'c1');
    };

    it('posts the code with the verifier and returns the token', async () => {
        stash();
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600, scope: 'openid' })));
        const out = await exchangeCode('code1', { redirectUri: 'http://app.test/callback', fetchImpl });
        expect(out).toEqual({ accessToken: 'tok', expiresIn: 3600, scope: 'openid' });
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe('http://issuer.test/v1/token');
        const body = new URLSearchParams(init.body as URLSearchParams);
        expect(Object.fromEntries(body)).toEqual({
            grant_type: 'authorization_code', code: 'code1', redirect_uri: 'http://app.test/callback', client_id: 'c1', code_verifier: 'v1',
        });
        expect(sessionStorage.getItem(PKCE_KEYS.verifier)).toBeNull();
    });

    it('exchanges at the token path stored at sign-in, once', async () => {
        stash();
        sessionStorage.setItem(PKCE_KEYS.tokenPath, '/protocol/openid-connect/token');
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ access_token: 'tok' })));
        await exchangeCode('c', { redirectUri: 'r', fetchImpl });
        expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe('http://issuer.test/protocol/openid-connect/token');
        expect(sessionStorage.getItem(PKCE_KEYS.tokenPath)).toBeNull();
    });

    it('defaults the lifetime and is tried once', async () => {
        stash();
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ access_token: 'tok' })));
        expect((await exchangeCode('c', { redirectUri: 'r', fetchImpl, defaultExpiresIn: 900 })).expiresIn).toBe(900);
        await expect(exchangeCode('c', { redirectUri: 'r', fetchImpl })).rejects.toThrow(/sign in again/);
    });

    it('refuses an issuer error', async () => {
        stash();
        const fetchImpl = vi.fn(async () => new Response('{"error":"invalid_grant"}', { status: 400 }));
        await expect(exchangeCode('c', { redirectUri: 'r', fetchImpl })).rejects.toThrow('Token exchange failed');
        expect(sessionStorage.getItem(PKCE_KEYS.verifier)).toBeNull();
    });
});

describe('token reading (display only)', () => {
    it('reads scp arrays and scope strings', () => {
        expect(tokenScopes(jwt({ scp: ['openid', 'platform:admin', 7] }))).toEqual(['openid', 'platform:admin']);
        expect(tokenScopes(jwt({ scope: 'a  b' }))).toEqual(['a', 'b']);
        expect(tokenScopes('not-a-jwt')).toEqual([]);
        expect(tokenScopes(undefined)).toEqual([]);
    });

    it('reads expiry', () => {
        const now = 1_800_000_000_000;
        expect(tokenExpirySeconds(jwt({ exp: now / 1000 + 90 }), now)).toBe(90);
        expect(tokenExpirySeconds(jwt({ exp: now / 1000 - 5 }), now)).toBe(0);
        expect(tokenExpirySeconds(jwt({}), now)).toBeUndefined();
        expect(tokenClaims('a.%%%.c')).toBeUndefined();
    });
});
