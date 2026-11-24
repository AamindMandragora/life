// Life REST API (/api/...; /api/v2/... is an alias). See API.md.
import * as db from './db.js';
import { FORMS, TYPES, mergeForms, doneStatus, formKey, isTimed } from '../public/model.js';
import { parseQuick } from '../public/quick.js';
import { dayAgenda, calories } from './agenda.js';
import { makeToken, sha256 } from './auth.js';
import { transit } from './transit.js';
import { prepDue } from '../public/model.js';

export const json = (d, status = 200, headers = {}) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json', ...headers } });
const PRIVATE = new Set(['push_subs', 'push_last']);
const publicSettings = (s) => Object.fromEntries(Object.entries(s).filter(([k]) => !PRIVATE.has(k)));

async function formsFor(env, uid) {
  const s = await db.getSettings(env, uid);
  return { forms: mergeForms(s.forms), settings: s };
}

// Turns a parsed quick-add (public/quick.js) into entries to create.
export function quickToEntries(p, extra = {}) {
  const main = { type: p.type, form: p.form, title: p.title, status: p.status, date: extra.date && !p.date ? extra.date : p.date, minutes: p.minutes, rrule: p.rrule, tags: p.tags, data: p.data, links: p.parent ? [{ type: p.parent.type, to: p.parent.id }] : [] };
  main.id = crypto.randomUUID();
  if (p.prep?.length) main.data = { ...main.data, prep_lead: 'night' };
  // "- bring X": a prep task linked before the new entry (its first occurrence when it repeats), due by the prep time.
  const occ = main.rrule && main.date && main.type === 'event' ? main.date.slice(0, 10) : null;
  const prep = (p.prep || []).map((t) => ({ type: 'task', title: t, tags: p.tags, date: main.date ? prepDue(main.date, 'night', extra.now) : null, links: [{ type: 'before', to: main.id, occ }] }));
  return [main, ...prep];
}
export async function quickContext(env, uid, settings) {
  const { results } = await env.DB.prepare("SELECT id, title, form FROM entries WHERE user_id=? AND form IN ('course','project','person')").bind(uid).all();
  const { results: tg } = await env.DB.prepare('SELECT DISTINCT tag FROM entry_tags WHERE user_id=? UNION SELECT path FROM tags WHERE user_id=?').bind(uid, uid).all();
  const { results: ct } = await env.DB.prepare("SELECT t.entry_id, t.tag FROM entry_tags t JOIN entries e ON e.id=t.entry_id WHERE e.user_id=? AND e.form='course'").bind(uid).all();
  const courseTags = {};
  for (const r of ct) (courseTags[r.entry_id] ||= []).push(r.tag);
  return {
    now: await db.localNow(env, uid, settings),
    courses: results.filter((r) => r.form === 'course').map((r) => ({ ...r, tags: courseTags[r.id] || ['school'] })),
    projects: results.filter((r) => r.form === 'project'), people: results.filter((r) => r.form === 'person'),
    tags: tg.map((r) => r.tag),
  };
}

export async function handleApi(req, env, url, uid) {
  const m = req.method;
  const parts = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent); // after /api
  if (parts[0] === 'v2') parts.shift(); // old /api/v2 paths keep working
  const [res, id, sub] = parts;
  const body = async () => { try { return await req.json(); } catch { throw db.httpError(400, 'Body must be JSON'); } };
  const sp = Object.fromEntries(url.searchParams);

  if (!res) return json({ api: 'life', docs: `${url.origin}/api.md`, sdk: `${url.origin}/sdk.js` });
  if (res === 'me') return json({ user: uid });
  if (res === 'transit' && m === 'GET') return json(await transit(env, id, sp, await db.getSettings(env, uid)));
  if (res === 'all' && m === 'GET') {
    const all = await db.loadAll(env, uid);
    return json({ ...all, settings: publicSettings(all.settings), forms: mergeForms(all.settings.forms), user: uid });
  }
  if (res === 'forms' && m === 'GET') return json((await formsFor(env, uid)).forms);

  if (res === 'entries') {
    const { forms } = await formsFor(env, uid);
    if (!id) {
      if (m === 'GET') return json(await db.listEntries(env, uid, sp, forms));
      if (m === 'POST') {
        const b = await body();
        const list = Array.isArray(b) ? b : Array.isArray(b.entries) ? b.entries : [b];
        const made = await db.createEntries(env, uid, list, forms);
        return json(Array.isArray(b) || b.entries ? made : made[0], 201);
      }
    } else {
      if (sub === 'links' && m === 'GET') return json(await db.listLinks(env, uid, (await db.getEntry(env, uid, id)).id));
      if (sub === 'done' && m === 'POST') {
        const b = await req.json().catch(() => ({}));
        return json(await db.completeEntry(env, uid, id, { on: b.on || sp.on, undo: b.undo }, forms));
      }
      if (m === 'GET') {
        const e = await db.getEntry(env, uid, id);
        return json({ ...e, links: await db.listLinks(env, uid, e.id) });
      }
      if (m === 'PATCH' || m === 'PUT') return json(await db.updateEntry(env, uid, id, await body(), forms));
      if (m === 'DELETE') return json(await db.deleteEntry(env, uid, id, sp.cascade || ''));
    }
  }

  if (res === 'links') {
    if (m === 'GET') return json(await db.listLinks(env, uid, sp.entry));
    if (m === 'POST' && !id) {
      const b = await body();
      const list = Array.isArray(b) ? b : [b];
      const out = [];
      const { forms } = await formsFor(env, uid);
      for (const l of list) out.push(await db.addLink(env, uid, { from_id: l.from_id || l.from, to_id: l.to_id || l.to, to_occ: l.to_occ || l.occ || l.occurrence, type: l.type, offset_min: l.offset_min, data: l.data }, forms));
      return json(Array.isArray(b) ? out : out[0], 201);
    }
    if (m === 'DELETE' && id) return json(await db.deleteLink(env, uid, id));
  }

  if (res === 'tags') {
    const path = parts.slice(1).join('/');
    if (m === 'GET') return json(await db.listTags(env, uid));
    if (m === 'POST' && path === 'rename') { const b = await body(); return json(await db.renameTag(env, uid, b.from, b.to)); }
    if (m === 'PUT' && path) return json(await db.putTag(env, uid, path, await body()));
    if (m === 'DELETE' && path) return json(await db.deleteTag(env, uid, path));
  }

  if (res === 'day' && m === 'GET') {
    const all = await db.loadAll(env, uid);
    const nowL = await db.localNow(env, uid, all.settings);
    return json(dayAgenda(all, id || nowL.slice(0, 10), nowL));
  }
  if (res === 'calories' && m === 'GET') {
    const all = await db.loadAll(env, uid);
    return json(calories(all, id || (await db.localNow(env, uid, all.settings)).slice(0, 10)));
  }
  if (res === 'food' && m === 'POST') {
    const b = await body();
    const nowL = await db.localNow(env, uid);
    let { title, kcal, protein, carbs, fat, servings = 1, meal, date } = b;
    const links = [];
    if (meal) {
      const r = await db.getEntry(env, uid, meal);
      title ||= r.title;
      kcal ??= (Number(r.data.kcal) || 0) * Number(servings);
      protein ??= (Number(r.data.protein) || 0) * Number(servings);
      if (r.data.carbs != null) carbs ??= Number(r.data.carbs) * Number(servings);
      if (r.data.fat != null) fat ??= Number(r.data.fat) * Number(servings);
      links.push({ type: 'about', to: r.id });
    }
    if (!title) throw db.httpError(400, 'title or meal is required');
    const [made] = await db.createEntries(env, uid, [{ type: 'log', form: 'food', title, date: date || nowL, notes: b.notes, data: { kcal: kcal != null ? Math.round(Number(kcal)) : null, protein: protein != null ? Math.round(Number(protein)) : null, carbs: carbs != null ? Math.round(Number(carbs)) : null, fat: fat != null ? Math.round(Number(fat)) : null, servings: Number(servings) !== 1 ? Number(servings) : null }, links }]);
    return json(made, 201);
  }
  if (res === 'quick' && m === 'POST') {
    const b = await body();
    if (!b.text) throw db.httpError(400, 'text is required');
    const s = await db.getSettings(env, uid);
    const ctx = await quickContext(env, uid, s);
    const p = parseQuick(String(b.text), { ...ctx, form: b.form });
    if (b.dry_run) return json(p);
    const list = quickToEntries(p, { date: b.date, now: ctx.now });
    const made = await db.createEntries(env, uid, list, mergeForms(s.forms));
    return json({ parsed: p, created: made }, 201);
  }

  if (res === 'settings') {
    if (m === 'GET') return json(publicSettings(await db.getSettings(env, uid)));
    if (m === 'PUT' && id) {
      if (PRIVATE.has(id)) throw db.httpError(400, 'That setting is managed by the server');
      await db.putSetting(env, uid, id, await body());
      return json({ ok: true });
    }
  }

  if (res === 'tokens') {
    if (m === 'GET') return json((await env.DB.prepare('SELECT substr(hash,1,12) id, scope, label, created_at, last_used FROM tokens WHERE user_id=?').bind(uid).all()).results);
    if (m === 'POST') { const b = await req.json().catch(() => ({})); const scope = ['api', 'feed', 'mcp'].includes(b.scope) ? b.scope : 'api'; const token = await makeToken(env, uid, scope, b.label || null); return json({ token, scope, ...(scope === 'feed' ? { url: `${url.origin}/cal/${token}.ics` } : scope === 'mcp' ? { url: `${url.origin}/mcp/${token}` } : {}) }, 201); }
    if (m === 'DELETE' && id) { await env.DB.prepare('DELETE FROM tokens WHERE user_id=? AND substr(hash,1,12)=?').bind(uid, id).run(); return json({ ok: true }); }
  }

  if (res === 'export' && m === 'GET') {
    const all = await db.loadAll(env, uid);
    return json({ version: 2, exported_at: new Date().toISOString(), ...all, settings: publicSettings(all.settings) });
  }
  return json({ error: 'not found' }, 404);
}
export { sha256, TYPES, FORMS, isTimed };
