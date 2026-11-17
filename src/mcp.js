// Remote MCP server (Streamable HTTP, JSON responses) so Claude can read and edit Life directly.
import * as db from './db.js';
import { FORMS, TYPES, LINK_TYPES, mergeForms, isDone, formKey, doneStatus } from '../public/model.js';
import { parseQuick } from '../public/quick.js';
import { dayAgenda, calories } from './agenda.js';
import { quickContext, quickToEntries } from './api.js';

const PROTOCOL = '2025-06-18';
const PRIVATE = new Set(['push_subs', 'push_last']);

const formDocs = Object.entries(FORMS).filter(([k]) => !TYPES.includes(k))
  .map(([k, v]) => `- ${k} (${v.type}, ${v.label}${v.tags ? ', tags ' + v.tags.join('/') : ''}): statuses ${v.statuses ? v.statuses.join('|') : 'none'}; date = ${v.dateLabel || 'unused'}; data: ${v.fields.map((f) => f[0]).join(', ') || '-'}`).join('\n');

const INSTRUCTIONS = `Life is the user's personal tracker. Everything is an entry with a type:
- thing: a concept (recipe, person, friend, course, project, place, pantry item, startup, goal, gym plan)
- task: to do, maybe with a due date (homework, buy chicken, "GPU backend" for cherimoya)
- event: at a time; may recur with an RFC 5545 rrule (class meetings, gym sessions, interviews, chats, work sessions)
- log: a record (food eaten with kcal/protein, weigh-ins, workouts)
Entry fields: {id, type, form, title, status, date, minutes, rrule, notes, data, tags}. Dates are floating local time: "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM". Call get_day first for today's date.
Tags are slash paths and classify entries: school, school/CS 374, gym, food, jobs, projects, social, goals, places. Filtering by "school" includes "school/CS 374".
Links relate entries: ${Object.keys(LINK_TYPES).join(', ')}. "before"/"during"/"after" = a task to do before, during or after an event (or a person chat); "part-of" = assignment -> course, task -> project; "session-of" = a work-session event (a scheduled time block) for a task; "about" = related: food log -> recipe, "DM <name>" task -> person. A link can target one occurrence of a recurring event (link.occurrence = YYYY-MM-DD), e.g. a task to finish before today's class; without it, it targets the whole series.
People are things (form person). Reaching out is a task ("DM Ada Lovelace") linked about the person; give it a time block with a session event linked session-of the task. Don't date a person with a time to mean "message them then".
A repeating task can be stood in for on one day by a specific task linked part-of the series with occurrence = that day ("Send one LinkedIn DM" on 2026-11-18 = "DM Alan Turing"); that occurrence then hides and its reminder comes from the specific task.
Forms (field presets; omit form for a plain task/event/thing/log):
${formDocs}
Repeating tasks: fixed cadence = a task with an rrule (mark one occurrence done with update_entry done + on); "again N days after done" = data.repeat = {after: N} (done moves the due date). Templates are things with form template (data: form, title, minutes, tags, before/during/after task titles). Saved views are tags whose config.query is a search like "type:task open due:<7d tag:school".
Work sessions: events with form session linked session-of a task/project; data.actual = minutes actually worked.
Recurring events: per-occurrence changes go in update_entry.occ {"YYYY-MM-DD": {"skip": true} | {"start": "...", "done": true}}. The gym schedule is recurring form=gym events; skip a gym day by setting occ[date].skip.
quick_add takes the app's quick-add language, e.g. "HW 11 374 due dec 1 9pm", "buy chicken", "interview with Modular fri 2pm - bring resume", "chicken bowl 600 kcal 45p".
Calories: log_food (title + kcal/protein/carbs/fat, or a meal id), calories shows today's total vs target. Shopping: shop tasks use data.store ("H Mart" for meat, "Schnucks" otherwise), data.qty, data.priority (now|soon|later).
Never add emoji or check marks to titles or notes unless the user typed them. When the user mentions an OA, interview, deadline, coffee chat, startup, grocery or event, add it here. For events, suggest prep tasks (gifts, things to bring) as "before" links.`;

const entrySchema = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: TYPES }, form: { type: 'string', description: 'Optional form (field preset)' }, title: { type: 'string' }, status: { type: 'string' },
    date: { type: 'string' }, minutes: { type: 'number' }, rrule: { type: 'string', description: 'Events only, e.g. FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20261209' },
    notes: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } }, data: { type: 'object' },
    links: { type: 'array', items: { type: 'object', properties: { type: { type: 'string' }, to: { type: 'string', description: 'id of the entry this one links to ("id@YYYY-MM-DD" for one occurrence of a recurring event)' }, occ: { type: 'string', description: 'optional occurrence YYYY-MM-DD' } } } },
  },
  required: ['title'],
};
const TOOLS = [
  { name: 'get_day', description: 'Agenda for one day: events (incl. recurring classes and gym), tasks and things due, overdue, friend check-ins, pushed calendar events, calories. Also returns the current local date/time. Defaults to today.', inputSchema: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD; omit for today' } } } },
  { name: 'find_entries', description: 'List or search entries. Filter by type, form, tag (includes nested tags), status, text, date range, a saved view (view = its tag path) or an ad-hoc query in the saved-view language (e.g. \'type:task open due:<7d tag:school\'). Done entries are excluded unless include_done is true.', inputSchema: { type: 'object', properties: { view: { type: 'string' }, query: { type: 'string' }, type: { type: 'string' }, form: { type: 'string', description: 'One form or comma-separated forms' }, tag: { type: 'string' }, status: { type: 'string' }, query: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, include_done: { type: 'boolean' }, limit: { type: 'number', description: 'Default 100' } } } },
  { name: 'get_entry', description: 'One entry by id (a unique prefix like the first 8 characters works), with its links resolved to titles.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'add_entries', description: 'Create one or more entries. type is inferred from form when given. Default tags come from the form unless tags is set. links: [{type, to}] links the new entry to existing ones.', inputSchema: { type: 'object', properties: { entries: { type: 'array', items: entrySchema } }, required: ['entries'] } },
  { name: 'quick_add', description: "Create entries from one line of the app's quick-add language (dates, times, #tags, 'every tue thu', '600 kcal', '- bring X' prep tasks). Use dry_run to preview.", inputSchema: { type: 'object', properties: { text: { type: 'string' }, form: { type: 'string', description: 'Force a form' }, dry_run: { type: 'boolean' } }, required: ['text'] } },
  { name: 'update_entry', description: 'Change an entry. data is merged (null removes a key). tags replaces; add_tags/remove_tags edit. occ edits single occurrences of a recurring event. done: true marks it done with the form-appropriate status (pass on for a recurring event).', inputSchema: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, status: { type: 'string' }, date: { type: ['string', 'null'] }, minutes: { type: ['number', 'null'] }, rrule: { type: ['string', 'null'] }, notes: { type: ['string', 'null'] }, data: { type: 'object' }, tags: { type: 'array', items: { type: 'string' } }, add_tags: { type: 'array', items: { type: 'string' } }, remove_tags: { type: 'array', items: { type: 'string' } }, occ: { type: 'object' }, done: { type: 'boolean' }, on: { type: 'string', description: 'Occurrence date for done on a recurring event' } }, required: ['id'] } },
  { name: 'delete_entry', description: 'Permanently delete an entry (its work sessions go too; cascade_before also deletes its prep tasks).', inputSchema: { type: 'object', properties: { id: { type: 'string' }, cascade_before: { type: 'boolean' } }, required: ['id'] } },
  { name: 'link', description: `Link two entries: from -> to with a type (${Object.keys(LINK_TYPES).join(', ')}, or custom). For one occurrence of a recurring event pass occurrence (YYYY-MM-DD, the key get_day returns) or to = "id@YYYY-MM-DD"; leave it out to link the whole series. A task linked before something is re-dated to its prep time and follows it when it moves. offset_min is optional.`, inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, type: { type: 'string' }, occurrence: { type: 'string', description: 'YYYY-MM-DD: link to that one occurrence of a recurring "to"' }, offset_min: { type: 'number' } }, required: ['from', 'to', 'type'] } },
  { name: 'unlink', description: 'Remove a link by its id (see get_entry).', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
  { name: 'log_food', description: 'Log food eaten. Give title with kcal and macros (protein/carbs/fat grams), or meal (a recipe id) and servings to use its per-serving numbers.', inputSchema: { type: 'object', properties: { title: { type: 'string' }, kcal: { type: 'number' }, protein: { type: 'number' }, carbs: { type: 'number' }, fat: { type: 'number' }, meal: { type: 'string' }, servings: { type: 'number' }, date: { type: 'string' }, notes: { type: 'string' } } } },
  { name: 'calories', description: 'Calories and protein eaten on a day vs target, the items, and the last 7 days.', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'shopping_list', description: 'Current shopping list grouped by store and priority, plus what is in the pantry.', inputSchema: { type: 'object', properties: {} } },
  { name: 'list_tags', description: 'All tags with entry counts and area settings.', inputSchema: { type: 'object', properties: {} } },
  { name: 'get_settings', description: 'Read settings (profile, targets, calendars, hidden_events, weekly_meals, exnotes, tz, forms). Pass keys to limit.', inputSchema: { type: 'object', properties: { keys: { type: 'array', items: { type: 'string' } } } } },
  { name: 'set_setting', description: 'Replace one setting value (read it first and send the whole updated value).', inputSchema: { type: 'object', properties: { key: { type: 'string' }, value: {} }, required: ['key', 'value'] } },
];
const slim = (e) => ({ id: e.id, type: e.type, form: e.form || undefined, title: e.title, status: e.status ?? undefined, date: e.date ?? undefined, minutes: e.minutes ?? undefined, rrule: e.rrule || undefined, tags: e.tags, notes: e.notes || undefined, data: Object.keys(e.data || {}).length ? e.data : undefined });

const handlers = {
  async get_day(env, uid, { date }) {
    const all = await db.loadAll(env, uid);
    const nowL = await db.localNow(env, uid, all.settings);
    return dayAgenda(all, date || nowL.slice(0, 10), nowL);
  },
  async find_entries(env, uid, a) {
    const forms = mergeForms((await db.getSettings(env, uid)).forms);
    let out = await db.listEntries(env, uid, { type: a.type, form: a.form || a.kind, tag: a.tag, status: a.status, from: a.from, to: a.to, query: a.query, view: a.view }, forms);
    if (!a.include_done && !a.status) out = out.filter((e) => !isDone(e, forms));
    return { count: out.length, entries: out.slice(0, a.limit || 100).map(slim) };
  },
  async get_entry(env, uid, { id }) {
    const e = await db.getEntry(env, uid, id);
    const links = await db.listLinks(env, uid, e.id);
    const titles = new Map();
    for (const l of links) for (const x of [l.from_id, l.to_id]) if (x !== e.id && !titles.has(x)) titles.set(x, (await db.getEntry(env, uid, x).catch(() => null))?.title);
    return { ...slim(e), links: links.map((l) => ({ id: l.id, type: l.type, direction: l.from_id === e.id ? 'out' : 'in', other: l.from_id === e.id ? l.to_id : l.from_id, other_title: titles.get(l.from_id === e.id ? l.to_id : l.from_id), occurrence: l.to_occ || undefined, offset_min: l.offset_min ?? undefined })) };
  },
  async add_entries(env, uid, { entries, items }) {
    const list = entries || (items || []).map((i) => ({ ...i, form: i.form || i.kind }));
    if (!Array.isArray(list) || !list.length) throw new Error('entries must be a non-empty array');
    const forms = mergeForms((await db.getSettings(env, uid)).forms);
    return { added: (await db.createEntries(env, uid, list, forms)).map(slim) };
  },
  async quick_add(env, uid, { text, form, dry_run }) {
    const s = await db.getSettings(env, uid);
    const ctx = await quickContext(env, uid, s);
    const p = parseQuick(String(text), { ...ctx, form });
    if (dry_run) return p;
    return { parsed: p, added: (await db.createEntries(env, uid, quickToEntries(p, { now: ctx.now }), mergeForms(s.forms))).map(slim) };
  },
  async update_entry(env, uid, a) {
    const forms = mergeForms((await db.getSettings(env, uid)).forms);
    const { id, done, on, ...patch } = a;
    if (done !== undefined) {
      const r = await db.completeEntry(env, uid, id, { on, undo: !done }, forms);
      if (!Object.keys(patch).length) return slim(r);
    }
    return slim(await db.updateEntry(env, uid, id, patch, forms));
  },
  async delete_entry(env, uid, { id, cascade_before }) { return db.deleteEntry(env, uid, id, cascade_before ? 'before' : ''); },
  async link(env, uid, a) { return db.addLink(env, uid, { from_id: a.from, to_id: a.to, to_occ: a.occurrence, type: a.type, offset_min: a.offset_min }, mergeForms((await db.getSettings(env, uid)).forms)); },
  async unlink(env, uid, { id }) { return db.deleteLink(env, uid, id); },
  async log_food(env, uid, a) {
    const nowL = await db.localNow(env, uid);
    let { title, kcal, protein, carbs, fat, servings = 1, meal, date, notes } = a;
    const links = [];
    if (meal) { const r = await db.getEntry(env, uid, meal); title ||= r.title; kcal ??= (Number(r.data.kcal) || 0) * servings; protein ??= (Number(r.data.protein) || 0) * servings; if (r.data.carbs != null) carbs ??= Number(r.data.carbs) * servings; if (r.data.fat != null) fat ??= Number(r.data.fat) * servings; links.push({ type: 'about', to: r.id }); }
    if (!title) throw new Error('title or meal is required');
    const [made] = await db.createEntries(env, uid, [{ type: 'log', form: 'food', title, date: date || nowL, notes, data: { kcal: kcal != null ? Math.round(kcal) : null, protein: protein != null ? Math.round(protein) : null, carbs: carbs != null ? Math.round(carbs) : null, fat: fat != null ? Math.round(fat) : null, servings: servings !== 1 ? servings : null }, links }]);
    const all = await db.loadAll(env, uid);
    const c = calories(all, made.date.slice(0, 10));
    return { logged: slim(made), today: { eaten: c.kcal, target: c.target_kcal, remaining: c.remaining_kcal, protein: c.protein, protein_target: c.target_protein, carbs: c.carbs, carbs_target: c.target_carbs, fat: c.fat, fat_target: c.target_fat } };
  },
  async calories(env, uid, { date }) {
    const all = await db.loadAll(env, uid);
    return calories(all, date || (await db.localNow(env, uid, all.settings)).slice(0, 10));
  },
  async shopping_list(env, uid) {
    const items = await db.listEntries(env, uid, { form: 'shop,pantry' });
    const by = {};
    for (const i of items.filter((x) => x.form === 'shop' && x.status !== 'bought')) ((by[i.data.store || 'Any store'] ||= {})[i.data.priority || 'now'] ||= []).push({ id: i.id, title: i.title, qty: i.data.qty, notes: i.notes || undefined });
    return { to_buy: by, pantry: items.filter((x) => x.form === 'pantry' && x.status === 'in').map((i) => ({ id: i.id, title: i.title, qty: i.data.qty, use_by: i.date })) };
  },
  async list_tags(env, uid) { return db.listTags(env, uid); },
  async get_settings(env, uid, { keys }) {
    const s = await db.getSettings(env, uid);
    const out = {};
    for (const [k, v] of Object.entries(s)) if (!PRIVATE.has(k) && (!keys || keys.includes(k))) out[k] = k.startsWith('pushcal:') ? { updated: v.updated, events: (v.events || []).length } : v;
    return out;
  },
  async set_setting(env, uid, { key, value }) {
    if (!key || PRIVATE.has(key) || key.startsWith('pushcal:')) throw new Error('That setting cannot be changed here');
    await db.putSetting(env, uid, key, value);
    return { ok: true, key };
  },
};
// v1 tool names still work (not listed).
Object.assign(handlers, { find_items: handlers.find_entries, get_item: handlers.get_entry, add_items: handlers.add_entries, update_item: handlers.update_entry, delete_item: handlers.delete_entry });

async function rpc(env, uid, msg) {
  const { id, method, params = {} } = msg;
  const ok = (result) => ({ jsonrpc: '2.0', id, result });
  const err = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (id === undefined || id === null) return null;
  switch (method) {
    case 'initialize': return ok({ protocolVersion: params.protocolVersion || PROTOCOL, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'life', version: '2.0.0' }, instructions: INSTRUCTIONS });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: TOOLS });
    case 'tools/call': {
      const h = handlers[params.name];
      if (!h) return err(-32602, 'Unknown tool ' + params.name);
      try { return ok({ content: [{ type: 'text', text: JSON.stringify(await h(env, uid, params.arguments || {}), null, 1) }] }); }
      catch (e) { return ok({ content: [{ type: 'text', text: 'Error: ' + (e?.message || e) }], isError: true }); }
    }
    case 'resources/list': return ok({ resources: [] });
    case 'prompts/list': return ok({ prompts: [] });
    default: return err(-32601, 'Method not found: ' + method);
  }
}

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, GET, DELETE, OPTIONS', 'access-control-expose-headers': 'mcp-session-id' };
export async function handleMcp(req, env, uid) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method === 'GET') return new Response('Method not allowed', { status: 405, headers: { ...CORS, allow: 'POST' } });
  if (req.method === 'DELETE') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: CORS });
  let body;
  try { body = await req.json(); } catch { return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400, headers: CORS }); }
  const batch = Array.isArray(body);
  const out = (await Promise.all((batch ? body : [body]).map((m) => rpc(env, uid, m)))).filter(Boolean);
  if (!out.length) return new Response(null, { status: 202, headers: CORS });
  return Response.json(batch ? out : out[0], { headers: { ...CORS, 'mcp-session-id': 'life' } });
}
