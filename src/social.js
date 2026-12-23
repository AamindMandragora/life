// Sharing: invite links, friends, and what friends can see of each other.
import * as db from './store.js';
import { progress, forFriend } from './game.js';
import { makeToken, OWNER } from './auth.js';
import { hasTag, normTag, liveItems } from '../public/core.js';

const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } });
const code = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
const DAY = 86400000;

export async function userName(env, uid) {
  const r = await env.DB.prepare('SELECT name FROM users WHERE id=?').bind(uid).first();
  return r?.name || (uid === OWNER ? 'Me' : 'Friend');
}
export async function setName(env, uid, name) {
  name = String(name || '').trim().slice(0, 40);
  if (!name) throw db.httpError(400, 'name is required');
  await env.DB.prepare('INSERT INTO users (id,name,created_at) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name').bind(uid, name, new Date().toISOString()).run();
  return { id: uid, name };
}
export async function friendIds(env, uid) {
  return (await env.DB.prepare('SELECT friend_id FROM friends WHERE user_id=? ORDER BY created_at, friend_id').bind(uid).all()).results.map((r) => r.friend_id);
}
export async function befriend(env, a, b) {
  if (a === b) return;
  const t = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO friends (user_id,friend_id,created_at) VALUES (?,?,?)').bind(a, b, t),
    env.DB.prepare('INSERT OR IGNORE INTO friends (user_id,friend_id,created_at) VALUES (?,?,?)').bind(b, a, t),
  ]);
}
export async function makeInvite(env, uid, kind = 'friend', days = 7) {
  const c = code();
  await env.DB.prepare('INSERT INTO invites (code,user_id,kind,created_at,expires) VALUES (?,?,?,?,?)').bind(c, uid, kind, new Date().toISOString(), Date.now() + days * DAY).run();
  return c;
}
// A usable code of this kind, or null.
export async function readInvite(env, c, kind) {
  if (!c || !/^[0-9a-f]{32}$/.test(c)) return null;
  const r = await env.DB.prepare('SELECT * FROM invites WHERE code=?').bind(c).first();
  if (!r || r.kind !== kind || r.used_by || r.expires < Date.now()) return null;
  return r;
}
export const useInvite = (env, c, by) => env.DB.prepare('UPDATE invites SET used_by=? WHERE code=?').bind(by, c).run();

// What a friend may see: everything except items under a private or archived tag, or marked fields.private.
export function shareable(all) {
  const priv = Object.entries(all.tags).filter(([, c]) => c?.private).map(([p]) => p);
  const items = liveItems(all.items, all.tags).filter((x) => !x.fields?.private && !priv.some((p) => hasTag(x, p)));
  const ids = new Set(items.map((x) => x.id));
  return { items, rels: all.rels.filter((r) => ids.has(r.from_id) && ids.has(r.to_id)), tags: Object.fromEntries(Object.entries(all.tags).filter(([p]) => !priv.some((q) => p === q || p.startsWith(q + '/')))) };
}

// Public endpoints (no account yet): look at an invite, or use it to make an account.
export async function handleJoin(req, env, url) {
  const c = url.pathname.split('/')[3];
  const inv = await readInvite(env, c, 'friend');
  if (!inv) return json({ error: 'This invite link is used up or expired. Ask for a new one.' }, 404);
  if (req.method === 'GET') return json({ from: await userName(env, inv.user_id) });
  if (req.method !== 'POST') return json({ error: 'not found' }, 404);
  const b = await req.json().catch(() => ({}));
  const name = String(b.name || '').trim().slice(0, 40);
  if (!name) return json({ error: 'Tell us your name' }, 400);
  const uid = 'u_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  await env.DB.prepare('INSERT INTO users (id,name,created_at) VALUES (?,?,?)').bind(uid, name, new Date().toISOString()).run();
  await useInvite(env, c, uid);
  await befriend(env, inv.user_id, uid);
  await ensureHandle(env, uid);
  const token = await makeToken(env, uid, 'api', 'invite sign-up');
  return json({ token, user: uid, name, friend: await userName(env, inv.user_id) }, 201);
}

// Signed-in endpoints under /api.
export async function handleSocial(req, env, url, uid, res, id, sub) {
  const m = req.method;
  if (res === 'me' && (m === 'PUT' || m === 'PATCH')) {
    const b = await req.json().catch(() => ({}));
    if (b.handle !== undefined) await setHandle(env, uid, b.handle);
    if (b.name !== undefined) await setName(env, uid, b.name);
    if (b.color !== undefined) {
      if (b.color !== null && !/^#[0-9a-f]{6}$/i.test(b.color)) throw db.httpError(400, 'color must be #rrggbb');
      await db.putSetting(env, uid, 'color', b.color);
    }
    return json({ id: uid, name: await userName(env, uid), handle: await ensureHandle(env, uid), color: await colorOf(env, uid) });
  }
  if (res === 'requests') {
    if (m === 'GET') return json(await requestsOf(env, uid));
    const b = await req.json().catch(() => ({}));
    if (m === 'POST' && !id) return json(await requestFriend(env, uid, b.handle), 201);
    if (m === 'POST' && id && sub === 'accept') return json(await acceptFriend(env, uid, id));
    if (m === 'DELETE' && id) return json(await dropRequest(env, uid, id));
  }
  if (res === 'invites' && m === 'POST' && !id) {
    const c = await makeInvite(env, uid, 'friend');
    return json({ code: c, url: `${url.origin}/#/join/${c}`, expires_in_days: 7 }, 201);
  }
  if (res === 'invites' && id && sub === 'accept' && m === 'POST') {
    const inv = await readInvite(env, id, 'friend');
    if (!inv) return json({ error: 'This invite link is used up or expired.' }, 404);
    if (inv.user_id === uid) return json({ error: 'That is your own invite. Send it to someone else.' }, 400);
    await useInvite(env, id, uid);
    await befriend(env, inv.user_id, uid);
    return json({ ok: true, friend: { id: inv.user_id, name: await userName(env, inv.user_id) } });
  }
  if (res === 'login-link' && m === 'POST') {
    // A short-lived code that attaches the next Google sign-in to this account.
    const c = await makeInvite(env, uid, 'link', 1 / 96);
    return json({ code: c }, 201);
  }
  if (res === 'friends') {
    if (m === 'GET' && !id) return json(await friendsOf(env, uid));
    if (m === 'DELETE' && id) return json(await unfriend(env, uid, id));
    if (m === 'GET' && id) {
      if (!(await friendIds(env, uid)).includes(id)) return json({ error: 'Not your friend' }, 403);
      return json({ id, name: await userName(env, id), ...shareable(await db.loadAll(env, id)) });
    }
  }
  if (res === 'shares') {
    if (m === 'GET' && !id) return json(await sharesOf(env, uid));
    if (m === 'GET' && id) return json(await sharedContent(env, uid, id));
    if (m === 'POST' && !id) return json(await share(env, uid, await req.json().catch(() => ({}))), 201);
    if (m === 'DELETE' && id) return json(await unshare(env, uid, id));
  }
  if (res === 'together' && m === 'GET') {
    // You and every friend: their shareable items, for the shared dashboard.
    const ids = [uid, ...(await friendIds(env, uid))];
    const people = await Promise.all(ids.map(async (p) => {
      const all = await db.loadAll(env, p);
      const s = p === uid ? { items: all.items, rels: all.rels, tags: all.tags } : shareable(all);
      const pr = await progress(env, p);
      const priv = Object.entries(all.tags || {}).filter(([, c]) => c?.private).map(([t]) => t);
      return { id: p, name: await userName(env, p), color: all.settings?.color || null, me: p === uid, ...s, progress: p === uid ? pr : forFriend(pr, priv) };
    }));
    return json({ people });
  }
  return null;
}

// ---------- handles and friend requests ----------
// Everyone has a unique @handle (3-20 of a-z, 0-9, _). Send a request to a handle; when they accept (or had already asked you), you're friends.
export const HANDLE_RE = /^[a-z0-9_]{3,20}$/;
const normHandle = (h) => String(h || '').trim().replace(/^@/, '').toLowerCase();
export async function handleOf(env, uid) {
  return (await env.DB.prepare('SELECT handle FROM handles WHERE user_id=?').bind(uid).first())?.handle || null;
}
// Gives an account a handle from its name if it has none (name, name2, name3...).
export async function ensureHandle(env, uid) {
  const have = await handleOf(env, uid);
  if (have) return have;
  const base = (await userName(env, uid)).toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 16).padEnd(3, '0');
  for (let i = 0; i < 50; i++) {
    const h = i ? base + (i + 1) : base;
    const r = await env.DB.prepare('INSERT OR IGNORE INTO handles (handle,user_id) VALUES (?,?)').bind(h, uid).run();
    if (r.meta?.changes) return h;
    if (await handleOf(env, uid)) return handleOf(env, uid);
  }
  return null;
}
// After an OAuth sign-in: take the account's name and a handle from it, unless you've already picked your own.
const DEFAULT_NAME = /^(me|friend)?$/i, DEFAULT_HANDLE = /^(me|friend)0*\d*$/;
export async function adoptProfile(env, uid, prof) {
  const row = await env.DB.prepare('SELECT name, email FROM users WHERE id=?').bind(uid).first();
  const name = String(prof.name || '').trim().slice(0, 40);
  if (name && DEFAULT_NAME.test(row?.name || '')) await setName(env, uid, name);
  if (prof.email && !row?.email) await env.DB.prepare('UPDATE users SET email=? WHERE id=?').bind(prof.email, uid).run();
  const have = await handleOf(env, uid);
  if (have && !DEFAULT_HANDLE.test(have)) return;
  const local = String(prof.email || '').split('@')[0];
  const base = (local || name).toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 17).padEnd(3, '0');
  for (let i = 0; i < 50; i++) {
    const h = i ? base + (i + 1) : base;
    const taken = await env.DB.prepare('SELECT user_id FROM handles WHERE handle=?').bind(h).first();
    if (!taken || taken.user_id === uid) { await setHandle(env, uid, h); return; }
  }
}
export async function loginsOf(env, uid) {
  return (await env.DB.prepare('SELECT provider, login FROM identities WHERE user_id=? ORDER BY created_at').bind(uid).all()).results;
}

export async function setHandle(env, uid, h) {
  h = normHandle(h);
  if (!HANDLE_RE.test(h)) throw db.httpError(400, 'A handle is 3-20 letters, numbers or _');
  const taken = await env.DB.prepare('SELECT user_id FROM handles WHERE handle=?').bind(h).first();
  if (taken && taken.user_id !== uid) throw db.httpError(409, `@${h} is taken`);
  await env.DB.batch([env.DB.prepare('DELETE FROM handles WHERE user_id=?').bind(uid), env.DB.prepare('INSERT INTO handles (handle,user_id) VALUES (?,?)').bind(h, uid)]);
  return h;
}
export const colorOf = async (env, id) => (await db.getSettings(env, id)).color || null;
const person = async (env, id) => ({ id, name: await userName(env, id), handle: await handleOf(env, id), color: await colorOf(env, id) });
export async function requestsOf(env, uid) {
  const [inc, out] = await Promise.all([
    env.DB.prepare('SELECT from_id id FROM friend_requests WHERE to_id=? ORDER BY created_at').bind(uid).all(),
    env.DB.prepare('SELECT to_id id FROM friend_requests WHERE from_id=? ORDER BY created_at').bind(uid).all(),
  ]);
  return { incoming: await Promise.all(inc.results.map((r) => person(env, r.id))), outgoing: await Promise.all(out.results.map((r) => person(env, r.id))) };
}
export async function friendsOf(env, uid) {
  return Promise.all((await friendIds(env, uid)).map((id) => person(env, id)));
}
// Sends a request by handle. If they already asked you, you become friends right away.
export async function requestFriend(env, uid, h) {
  h = normHandle(h);
  const r = await env.DB.prepare('SELECT user_id FROM handles WHERE handle=?').bind(h).first();
  if (!r) throw db.httpError(404, `Nobody is called @${h}`);
  const to = r.user_id;
  if (to === uid) throw db.httpError(400, "That's you");
  if ((await friendIds(env, uid)).includes(to)) return { status: 'friends', friend: await person(env, to) };
  const back = await env.DB.prepare('SELECT 1 FROM friend_requests WHERE from_id=? AND to_id=?').bind(to, uid).first();
  if (back) { await acceptFriend(env, uid, to); return { status: 'friends', friend: await person(env, to) }; }
  await env.DB.prepare('INSERT OR IGNORE INTO friend_requests (from_id,to_id,created_at) VALUES (?,?,?)').bind(uid, to, new Date().toISOString()).run();
  return { status: 'requested', to: await person(env, to) };
}
export async function acceptFriend(env, uid, from) {
  const r = await env.DB.prepare('SELECT 1 FROM friend_requests WHERE from_id=? AND to_id=?').bind(from, uid).first();
  if (!r) throw db.httpError(404, 'No request from that person');
  await befriend(env, uid, from);
  await env.DB.prepare('DELETE FROM friend_requests WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?)').bind(from, uid, uid, from).run();
  return { status: 'friends', friend: await person(env, from) };
}
// Declines an incoming request, or cancels one you sent.
export async function dropRequest(env, uid, other) {
  await env.DB.prepare('DELETE FROM friend_requests WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?)').bind(other, uid, uid, other).run();
  return { ok: true };
}
export async function unfriend(env, uid, other) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM friends WHERE user_id=? AND friend_id=?').bind(uid, other),
    env.DB.prepare('DELETE FROM friends WHERE user_id=? AND friend_id=?').bind(other, uid),
    env.DB.prepare('DELETE FROM shares WHERE (owner_id=? AND to_id=?) OR (owner_id=? AND to_id=?)').bind(uid, other, other, uid),
  ]);
  return { ok: true };
}

// ---------- sharing one page or saved view with a friend ----------
// A share lets one friend open that page or view read-only. A shared page includes items under a private tag
// (sharing it is the explicit choice), but never items marked fields.private.
async function shareName(env, s) {
  if (s.kind === 'view') return (await env.DB.prepare('SELECT name FROM views WHERE id=? AND user_id=?').bind(s.ref, s.owner_id).first())?.name || 'View';
  const t = await env.DB.prepare('SELECT config FROM tagdefs WHERE user_id=? AND path=?').bind(s.owner_id, s.ref).first();
  try { return JSON.parse(t?.config || '{}').label || s.ref.split('/').pop(); } catch { return s.ref.split('/').pop(); }
}
const shareOut = async (env, s) => ({ id: s.id, kind: s.kind, ref: s.ref, name: await shareName(env, s), owner: { id: s.owner_id, name: await userName(env, s.owner_id) }, to: { id: s.to_id, name: await userName(env, s.to_id) }, created_at: s.created_at });
export async function sharesOf(env, uid) {
  const { results: out } = await env.DB.prepare('SELECT * FROM shares WHERE owner_id=? ORDER BY created_at').bind(uid).all();
  const { results: inc } = await env.DB.prepare('SELECT * FROM shares WHERE to_id=? ORDER BY created_at').bind(uid).all();
  return { out: await Promise.all(out.map((s) => shareOut(env, s))), in: await Promise.all(inc.map((s) => shareOut(env, s))) };
}
export async function share(env, uid, b) {
  const kind = b?.kind, ref = String(b?.ref || '').trim(), to = String(b?.to || '');
  if (!['tag', 'view'].includes(kind)) throw db.httpError(400, 'kind must be tag or view');
  if (!ref) throw db.httpError(400, 'ref required: the tag path or view id');
  const friend = await resolveFriend(env, uid, to); // friend id or @handle; 404 if not a friend
  if (kind === 'view' && !(await env.DB.prepare('SELECT 1 FROM views WHERE id=? AND user_id=?').bind(ref, uid).first())) throw db.httpError(404, 'No such view');
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT OR IGNORE INTO shares (id, owner_id, to_id, kind, ref, created_at) VALUES (?,?,?,?,?,?)').bind(id, uid, friend, kind, kind === 'tag' ? normTag(ref) : ref, new Date().toISOString()).run();
  const row = await env.DB.prepare('SELECT * FROM shares WHERE owner_id=? AND to_id=? AND kind=? AND ref=?').bind(uid, friend, kind, kind === 'tag' ? normTag(ref) : ref).first();
  return shareOut(env, row);
}
export async function unshare(env, uid, id) {
  await env.DB.prepare('DELETE FROM shares WHERE id=? AND (owner_id=? OR to_id=?)').bind(id, uid, uid).run();
  return { ok: true };
}
export async function sharedContent(env, uid, id) {
  const s = await env.DB.prepare('SELECT * FROM shares WHERE id=? AND (to_id=? OR owner_id=?)').bind(id, uid, uid).first();
  if (!s) throw db.httpError(404, 'Not shared with you');
  if (s.to_id === uid && !(await friendIds(env, uid)).includes(s.owner_id)) throw db.httpError(403, 'No longer friends');
  const all = await db.loadAll(env, s.owner_id);
  let items, config = null;
  if (s.kind === 'tag') items = all.items.filter((x) => hasTag(x, s.ref) && !x.fields?.private);
  else {
    const v = all.views.find((w) => w.id === s.ref);
    if (!v) throw db.httpError(404, 'That view was deleted');
    config = v.config; items = shareable(all).items;
  }
  const ids = new Set(items.map((x) => x.id));
  const tags = Object.fromEntries(Object.entries(all.tags || {}).filter(([p]) => s.kind === 'view' || p === s.ref || p.startsWith(s.ref + '/') || p === s.ref.split('/')[0]));
  return { share: await shareOut(env, s), items, rels: all.rels.filter((r) => ids.has(r.from_id) && ids.has(r.to_id)), tags, config };
}

// Resolves a friend by id or @handle (must be a friend of uid).
export async function resolveFriend(env, uid, who) {
  if (!who) throw db.httpError(400, 'friend is required');
  let id = String(who);
  if (!(await friendIds(env, uid)).includes(id)) {
    const r = await env.DB.prepare('SELECT user_id FROM handles WHERE handle=?').bind(id.replace(/^@/, '').toLowerCase()).first();
    id = r?.user_id;
  }
  if (!id || !(await friendIds(env, uid)).includes(id)) throw db.httpError(404, `${who} is not one of your friends`);
  return id;
}
