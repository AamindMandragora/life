// Auth for Life.
// - Env tokens keep their v1 meaning and map to the owner: APP_TOKEN (bearer), MCP_TOKEN (/mcp/<t>), FEED_TOKEN (/cal/<t>.ics), PUSH_TOKEN (/api/pushcal).
// - Per-user tokens live hashed in the tokens table (scope api | feed | mcp).
// - Optional OAuth sign-in (GitHub, Google) sets an HMAC-signed session cookie.
// - New accounts: SIGNUP=open lets anyone in; ALLOW is a comma list of GitHub logins / Google emails that may sign up.

import { readInvite, useInvite, befriend, adoptProfile } from './social.js';

export const OWNER = 'owner';
const enc = new TextEncoder();

export function safeEq(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
export async function sha256(s) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function hmac(secret, msg) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}

export async function tokenUser(env, tok, scope) {
  if (!tok) return null;
  const hash = await sha256(tok);
  const r = await env.DB.prepare('SELECT user_id, scope FROM tokens WHERE hash=?').bind(hash).first();
  if (!r || (scope && r.scope !== scope)) return null;
  env.DB.prepare('UPDATE tokens SET last_used=? WHERE hash=?').bind(new Date().toISOString(), hash).run().catch(() => {});
  return r.user_id;
}
export async function makeToken(env, uid, scope = 'api', label = null) {
  const raw = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const tok = `life_${scope}_${raw}`;
  await env.DB.prepare('INSERT INTO tokens (hash,user_id,scope,label,created_at) VALUES (?,?,?,?,?)').bind(await sha256(tok), uid, scope, label, new Date().toISOString()).run();
  return tok;
}

const bearer = (req) => (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
function cookie(req, name) {
  const m = (req.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : null;
}

// Who is calling the JSON API? Returns {uid, via} or null.
export async function apiUser(req, env) {
  const tok = bearer(req);
  if (tok) {
    if (safeEq(tok, env.APP_TOKEN)) return { uid: OWNER, via: 'app_token' };
    const uid = await tokenUser(env, tok, 'api');
    if (uid) return { uid, via: 'token' };
    // A stale or wrong key must not hide a valid sign-in session, so fall through to the cookie.
  }
  const s = await readSession(req, env);
  if (!s) return null;
  // Cookie auth: block cross-site writes by requiring a custom header (forces a CORS preflight).
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.get('x-life') !== '1') return null;
  return { uid: s, via: 'session' };
}
export async function pushUser(req, env) {
  const tok = bearer(req);
  if (safeEq(tok, env.PUSH_TOKEN) || safeEq(tok, env.APP_TOKEN)) return OWNER;
  return tokenUser(env, tok, 'api');
}
export async function pathUser(env, tok, envTok, scope) {
  if (envTok && safeEq(tok, envTok)) return OWNER;
  return tokenUser(env, tok, scope);
}

// ---------- sessions ----------
const SESSION_DAYS = 90;
export async function readSession(req, env) {
  const v = cookie(req, 'life_s');
  if (!v || !env.SESSION_SECRET) return null;
  const [uid, exp, sig] = v.split('.');
  if (!uid || !exp || !sig || Number(exp) < Date.now() / 1000) return null;
  return safeEq(sig, await hmac(env.SESSION_SECRET, `${uid}.${exp}`)) ? uid : null;
}
async function sessionCookie(env, uid) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const v = `${uid}.${exp}.${await hmac(env.SESSION_SECRET, `${uid}.${exp}`)}`;
  return `life_s=${encodeURIComponent(v)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}

// ---------- OAuth ----------
const PROVIDERS = {
  github: {
    auth: 'https://github.com/login/oauth/authorize', token: 'https://github.com/login/oauth/access_token', scope: 'read:user user:email',
    id: (env) => env.GITHUB_CLIENT_ID, secret: (env) => env.GITHUB_CLIENT_SECRET,
    async profile(at) {
      const u = await (await fetch('https://api.github.com/user', { headers: { authorization: `Bearer ${at}`, 'user-agent': 'life-app', accept: 'application/vnd.github+json' } })).json();
      return { subject: String(u.id), login: u.login, name: u.name || u.login, email: u.email || null };
    },
    owner: (env, p) => env.OWNER_GITHUB && p.login?.toLowerCase() === env.OWNER_GITHUB.toLowerCase(),
  },
  google: {
    auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', scope: 'openid email profile', extra: { prompt: 'select_account' },
    id: (env) => env.GOOGLE_CLIENT_ID, secret: (env) => env.GOOGLE_CLIENT_SECRET,
    async profile(at) {
      const u = await (await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { authorization: `Bearer ${at}` } })).json();
      return { subject: String(u.sub), login: u.email, name: u.name || u.email, email: u.email || null, verified: u.email_verified };
    },
    owner: (env, p) => env.OWNER_GOOGLE && p.verified && p.email?.toLowerCase() === env.OWNER_GOOGLE.toLowerCase(),
  },
};
export const oauthProviders = (env) => Object.keys(PROVIDERS).filter((k) => PROVIDERS[k].id(env) && PROVIDERS[k].secret(env) && env.SESSION_SECRET);

const allowed = (env, p) => String(env.ALLOW || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean).some((a) => a === String(p.login || '').toLowerCase() || (p.verified !== false && a === String(p.email || '').toLowerCase()));
const redirect = (to, headers = {}) => new Response(null, { status: 302, headers: { location: to, ...headers } });
const page = (msg, status = 400) => new Response(`<!doctype html><meta name="viewport" content="width=device-width"><body style="font:16px system-ui;padding:2rem;background:#f3efe7;color:#1f1c18"><p>${msg}</p><p><a href="/">Back to Life</a></p>`, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });

export async function handleAuth(req, env, url) {
  const [, , name, step] = url.pathname.split('/');
  if (name === 'logout') return redirect('/', { 'set-cookie': 'life_s=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0' });
  if (name === 'providers') return Response.json({ providers: oauthProviders(env) });
  const P = PROVIDERS[name];
  if (!P || !oauthProviders(env).includes(name)) return page('That sign-in method is not set up.', 404);
  const cb = `${url.origin}/auth/${name}/callback`;
  if (!step) {
    const state = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const q = new URLSearchParams({ client_id: P.id(env), redirect_uri: cb, scope: P.scope, state, response_type: 'code', ...(P.extra || {}) });
    // ?link=<code> attaches this login to an existing account; ?invite=<code> signs up through a friend's invite.
    const carry = ['link', 'invite'].map((k) => [k, url.searchParams.get(k)]).find(([, v]) => /^[0-9a-f]{32}$/.test(v || ''));
    const val = carry ? `${state}.${carry[0]}.${carry[1]}` : state;
    return redirect(`${P.auth}?${q}`, { 'set-cookie': `life_oauth=${val}; Path=/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=600` });
  }
  if (step !== 'callback') return page('Not found', 404);
  const state = url.searchParams.get('state');
  const [cState, carryKind, carryCode] = (cookie(req, 'life_oauth') || '').split('.');
  if (!state || !safeEq(state, cState || '')) return page('Sign-in expired. Try again.');
  const tr = await fetch(P.token, {
    method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: P.id(env), client_secret: P.secret(env), code: url.searchParams.get('code') || '', redirect_uri: cb, grant_type: 'authorization_code' }),
  });
  const tj = await tr.json().catch(() => ({}));
  const at = tj.access_token;
  if (!at) {
    const err = String(url.searchParams.get('error') || tj.error || 'no token');
    const hint = { invalid_client: 'Google says the client secret (or ID) is wrong. Re-set GOOGLE_CLIENT_SECRET.', redirect_uri_mismatch: `Add ${cb} as a redirect URI on the OAuth client.`, invalid_grant: 'That sign-in code expired or was already used. Try again.', access_denied: 'Sign-in was cancelled, or this Google account is not a test user on the OAuth consent screen.' }[err] || '';
    console.log('oauth failed', name, err, tj.error_description || '');
    return page(`Sign-in failed: <b>${err.replace(/[<>&]/g, '')}</b>${tj.error_description ? ' (' + String(tj.error_description).replace(/[<>&]/g, '') + ')' : ''}. ${hint}`);
  }
  const prof = await P.profile(at);
  let row = await env.DB.prepare('SELECT user_id FROM identities WHERE provider=? AND subject=?').bind(name, prof.subject).first();
  let uid = row?.user_id;
  if (!uid) {
    const inv = carryCode ? await readInvite(env, carryCode, carryKind === 'link' ? 'link' : 'friend') : null;
    if (inv && carryKind === 'link') { uid = inv.user_id; await useInvite(env, carryCode, uid); }
    else if (P.owner(env, prof)) uid = OWNER;
    else if (inv) {
      uid = 'u_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
      await env.DB.prepare('INSERT INTO users (id,name,email,created_at) VALUES (?,?,?,?)').bind(uid, prof.name, prof.email, new Date().toISOString()).run();
      await useInvite(env, carryCode, uid);
      await befriend(env, inv.user_id, uid);
    }
    else if (env.SIGNUP === 'open' || allowed(env, prof)) {
      uid = 'u_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
      await env.DB.prepare('INSERT INTO users (id,name,email,created_at) VALUES (?,?,?,?)').bind(uid, prof.name, prof.email, new Date().toISOString()).run();
    } else return page('This Life is private. Ask the owner to add you.', 403);
    await env.DB.prepare('INSERT OR REPLACE INTO identities (provider,subject,user_id,login,created_at) VALUES (?,?,?,?,?)').bind(name, prof.subject, uid, prof.login, new Date().toISOString()).run();
  } else if (prof.login) await env.DB.prepare('UPDATE identities SET login=? WHERE provider=? AND subject=?').bind(prof.login, name, prof.subject).run();
  await adoptProfile(env, uid, prof).catch((e) => console.log('adoptProfile', e));
  return redirect('/#/', { 'set-cookie': await sessionCookie(env, uid) });
}
