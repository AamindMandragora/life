// v1 compatibility: /api/items, /api/bulk, /api/settings, /api/export keep their old shape
// ({id, kind, title, status, date, data}) so v1 scripts and the old CLI keep working after a cut-over.
import * as db from './db.js';
import { mergeForms, linkIndex, expandRule, addDay } from '../public/model.js';
import { json } from './api.js';

const TO_KIND = { application: 'app', interview: 'jobevent', course: 'class', class: 'meeting' };
const TO_FORM = { app: 'application', jobevent: 'interview', class: 'course', meeting: 'class', task: null, event: null };
const AREA = new Set(['gym', 'food', 'jobs', 'school', 'projects', 'social']);
export const kindOf = (e) => (e.form ? TO_KIND[e.form] || e.form : e.type);

function toItem(e, ctx) {
  const data = { ...e.data };
  if (e.notes) data.notes = e.notes;
  if (e.minutes != null) data.minutes = e.minutes;
  if (e.type === 'task' && !e.form) { const a = e.tags.find((t) => AREA.has(t)); if (a) data.area = a; }
  if (ctx) {
    const before = ctx.L.out(e.id, 'before')[0];
    if (before) data.before = before.to_id;
    const course = e.form === 'assignment' && ctx.L.out(e.id, 'part-of').map((l) => ctx.byId.get(l.to_id)).find((x) => x?.form === 'course');
    if (course) data.class = course.title;
    const ses = ctx.L.in(e.id, 'session-of').map((l) => ctx.byId.get(l.from_id)).filter(Boolean);
    if (ses.length) data.sessions = ses.map((s) => ({ id: s.id, start: s.date, minutes: s.minutes, done: s.status === 'done' }));
  }
  if (e.tags.length) data.tags = e.tags;
  let date = e.date;
  if (e.rrule && ctx?.today) {
    // v1 clients don't know about recurrence: show the next occurrence (skips and moves applied).
    const next = expandRule(e.rrule, e.date, ctx.today, addDay(ctx.today, 120)).map((st) => { const ov = e.data.occ?.[st.slice(0, 10)]; return ov?.skip ? null : ov?.start || st; }).filter(Boolean).sort()[0];
    if (next) date = next;
    data.rrule = e.rrule;
  }
  return { id: e.id, kind: kindOf(e), title: e.title, status: e.status, date, data, created_at: e.created_at, updated_at: e.updated_at };
}

async function ctxFor(env, uid) {
  const all = await db.loadAll(env, uid);
  return { all, byId: new Map(all.entries.map((e) => [e.id, e])), L: linkIndex(all.links), today: (await db.localNow(env, uid, all.settings)).slice(0, 10) };
}

// v1 item → v2 entry (+links).
function fromItem(it, ctx, forms) {
  const kind = it.kind || 'task';
  const form = kind in TO_FORM ? TO_FORM[kind] : kind;
  const type = form ? forms[form]?.type : kind;
  if (!type) throw db.httpError(400, `Unknown kind ${kind}`);
  const { notes, minutes, area, before, class: cls, sessions, tags, prep, ...data } = it.data || {};
  const out = { id: it.id, type, form, title: it.title, status: it.status ?? undefined, date: it.date || null, notes, minutes, data, links: [] };
  let tg = tags || (form ? forms[form]?.tags : []) || [];
  if (area && AREA.has(area)) tg = [...tg, area];
  if (before) out.links.push({ type: 'before', to: before });
  if (cls && ctx) {
    const course = ctx.all.entries.find((e) => e.form === 'course' && e.title.toLowerCase() === String(cls).toLowerCase());
    if (course) { out.links.push({ type: 'part-of', to: course.id }); tg = [...tg, ...course.tags]; } else out.data.class = cls;
  }
  out.tags = [...new Set(tg)];
  return out;
}

export async function legacy(req, env, url, uid) {
  const m = req.method;
  const [, res, id] = url.pathname.split('/').filter(Boolean);
  const s = await db.getSettings(env, uid);
  const forms = mergeForms(s.forms);

  if (res === 'items') {
    if (m === 'GET' && !id) {
      const ctx = await ctxFor(env, uid);
      let items = ctx.all.entries.filter((e) => e.form !== 'session').map((e) => toItem(e, ctx));
      const kinds = url.searchParams.get('kind');
      if (kinds) { const k = new Set(kinds.split(',')); items = items.filter((i) => k.has(i.kind)); }
      return json(items);
    }
    if (m === 'POST' && !id) {
      const ctx = await ctxFor(env, uid);
      const [made] = await db.createEntries(env, uid, [fromItem(await req.json(), ctx, forms)], forms);
      return json(toItem(made), 201);
    }
    if (!id) return json({ error: 'not found' }, 404);
    if (m === 'GET') { const ctx = await ctxFor(env, uid); const e = ctx.byId.get(id) || (await db.getEntry(env, uid, id)); return json(toItem(e, ctx)); }
    if (m === 'PATCH') {
      const p = await req.json();
      const cur = await db.getEntry(env, uid, id);
      const patch = {};
      for (const k of ['title', 'status', 'date']) if (p[k] !== undefined) patch[k] = p[k];
      if (p.kind && p.kind !== kindOf(cur)) { const f = TO_FORM[p.kind] ?? p.kind; patch.form = f; patch.type = f ? forms[f]?.type : p.kind; }
      if (p.data) {
        const { notes, minutes, area, before, class: cls, sessions, tags, ...data } = p.data;
        if (notes !== undefined) patch.notes = notes;
        if (minutes !== undefined) patch.minutes = minutes;
        if (area !== undefined && AREA.has(area)) patch.add_tags = [area];
        if (tags !== undefined) patch.tags = tags;
        if (Object.keys(data).length) patch.data = data;
        if (before) patch.links = [{ type: 'before', to: before }];
      }
      const n = await db.updateEntry(env, uid, id, patch, forms);
      return json(toItem(n));
    }
    if (m === 'DELETE') { await db.deleteEntry(env, uid, id); return json({ ok: true }); }
  }
  if (res === 'bulk' && m === 'POST') {
    const ctx = await ctxFor(env, uid);
    const { items } = await req.json();
    const made = await db.createEntries(env, uid, items.map((it) => fromItem(it, ctx, forms)), forms);
    return json({ inserted: made.length });
  }
  if (res === 'settings') {
    if (m === 'GET') { const { push_subs, push_last, ...rest } = s; return json(rest); }
    if (m === 'PUT' && id) { await db.putSetting(env, uid, id, await req.json()); return json({ ok: true }); }
  }
  if (res === 'export' && m === 'GET') {
    const ctx = await ctxFor(env, uid);
    const { push_subs, push_last, ...rest } = ctx.all.settings;
    return json({ items: ctx.all.entries.map((e) => toItem(e, ctx)), settings: rest, v2: { ...ctx.all, settings: rest } });
  }
  return null;
}
