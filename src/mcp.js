// Remote MCP server (Streamable HTTP, JSON responses) so Claude can read and edit Life directly.
import { KINDS, DEFAULT_GYM, DONE } from '../public/data.js';

const PROTOCOL = '2025-06-18';
const now = () => new Date().toISOString();
const parseRow = (r) => ({ ...r, data: JSON.parse(r.data || '{}') });
const DOW = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

function localToday(tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function localNow(tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'long' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute} (${tz})`;
}
const dowOf = (ymd) => DOW[new Date(ymd + 'T12:00:00Z').getUTCDay()];

function gymOn(settings, ymd) {
  const g = { ...DEFAULT_GYM, ...(settings.gym || {}), sessions: DEFAULT_GYM.sessions, names: DEFAULT_GYM.names, order: DEFAULT_GYM.order };
  const ov = g.overrides?.[ymd];
  if (ov?.skip) return { skipped: true };
  const c = dowOf(ymd);
  const place = (g.places && g.places[c]) || g.place;
  if (ov?.time) return { time: ov.time, place: ov.place || place, moved: true };
  if (g.start && ymd < g.start) return null;
  if ((g.lift_days || []).includes(c)) return { time: (g.times && g.times[c]) || g.time, place };
  return null;
}

const kindDocs = Object.entries(KINDS)
  .map(([k, v]) => `- ${k} (${v.label}): statuses ${v.statuses ? v.statuses.join('|') : 'none'}; date = ${v.date || 'unused'}${v.dateOnly ? ' (date only)' : ''}; data fields: ${v.fields.map((f) => f[0]).join(', ')}`)
  .join('\n');

const INSTRUCTIONS = `Life is the user's personal tracker (gym, food, jobs, school, social, goals). Everything is an "item": {id, kind, title, status, date, data}.
Dates are local time: "YYYY-MM-DD" for all-day/due dates, "YYYY-MM-DDTHH:MM" for timed things. Call get_day first if you need today's date.
Kinds:
${kindDocs}
Extra data fields: any item can have data.notes. Tasks with data.before = <item id> are prep tasks for that event ("before you go"). data.sessions = [{id,start,minutes,done}] are planned work blocks. Shop items use data.store ("H Mart" for meat, "Schnucks" for everything else), data.qty, data.priority (now|soon|later). Pantry items: status in|out, date = use-by, data.qty, data.where.
Never add emoji or check marks to titles or notes unless the user typed them. When the user mentions an OA, interview, deadline, coffee chat, startup, grocery or event, add it here. For events, suggest prep tasks (gifts, things to bring).`;

const TOOLS = [
  {
    name: 'get_day',
    description: "Agenda for one day: dated items, overdue open items, gym session, friend check-ins due, pushed calendar events. Also returns the current local date/time. Defaults to today.",
    inputSchema: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD; omit for today' } } },
  },
  {
    name: 'find_items',
    description: 'List or search items. Filter by kind(s), status, text in title/notes, and date range. Done/closed items are excluded unless include_done is true.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', description: 'One kind or comma-separated kinds' },
        status: { type: 'string' },
        query: { type: 'string', description: 'Case-insensitive text match on title and data' },
        from: { type: 'string', description: 'Earliest date (YYYY-MM-DD)' },
        to: { type: 'string', description: 'Latest date (YYYY-MM-DD)' },
        include_done: { type: 'boolean' },
        limit: { type: 'number', description: 'Default 100' },
      },
    },
  },
  {
    name: 'get_item',
    description: 'Get one item by id (a unique id prefix like the first 8 characters works).',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'add_items',
    description: 'Create one or more items.',
    inputSchema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: { kind: { type: 'string', enum: Object.keys(KINDS) }, title: { type: 'string' }, status: { type: 'string' }, date: { type: 'string' }, data: { type: 'object' } },
            required: ['kind', 'title'],
          },
        },
      },
      required: ['items'],
    },
  },
  {
    name: 'update_item',
    description: 'Change an item. data is merged into the existing data (set a key to null to remove it). Use status to mark things done (e.g. task "done", shop "bought").',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, title: { type: 'string' }, status: { type: 'string' }, date: { type: ['string', 'null'] }, data: { type: 'object' } },
      required: ['id'],
    },
  },
  {
    name: 'delete_item',
    description: 'Permanently delete an item.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'shopping_list',
    description: 'Current grocery/shopping list grouped by store, plus what is in the pantry.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_settings',
    description: 'Read settings (places with travel times and hours, gym schedule and overrides, targets, weekly_meals, tz, hidden_events). Pass keys to limit.',
    inputSchema: { type: 'object', properties: { keys: { type: 'array', items: { type: 'string' } } } },
  },
  {
    name: 'set_setting',
    description: 'Replace one setting value (read it first and send the whole updated value). Example: gym.overrides["2026-11-17"] = {skip:true} skips that gym day; {time:"18:00", place:"ARC"} moves it.',
    inputSchema: { type: 'object', properties: { key: { type: 'string' }, value: {} }, required: ['key', 'value'] },
  },
];

async function settingsOf(env) {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all();
  return Object.fromEntries(results.map((r) => [r.key, JSON.parse(r.value)]));
}
async function findOne(env, id) {
  if (!id) throw new Error('id is required');
  const { results } = await env.DB.prepare('SELECT * FROM items WHERE id LIKE ? LIMIT 2').bind(id.replace(/[%_]/g, '') + '%').all();
  if (!results.length) throw new Error('No item with id ' + id);
  if (results.length > 1) throw new Error('Id prefix is ambiguous; use more characters');
  return parseRow(results[0]);
}
const isDone = (it) => DONE.has(it.status);
const slim = (it) => ({ id: it.id, kind: it.kind, title: it.title, status: it.status, date: it.date, data: it.data });

const PRIVATE = new Set(['push_subs', 'push_last']);

const handlers = {
  async get_day(env, { date }) {
    const s = await settingsOf(env);
    const tz = s.tz || 'America/Chicago';
    const day = date || localToday(tz);
    const { results } = await env.DB.prepare("SELECT * FROM items WHERE kind NOT IN ('meal','lift','weigh','class')").all();
    const items = results.map(parseRow);
    const on = items.filter((i) => i.date && i.date.slice(0, 10) === day && i.kind !== 'friend' && i.kind !== 'shop');
    const overdue = day === localToday(tz) ? items.filter((i) => i.date && i.date.slice(0, 10) < day && !isDone(i) && ['task', 'assignment', 'jobevent', 'app', 'startup', 'person', 'project'].includes(i.kind)) : [];
    const friends = items.filter((i) => i.kind === 'friend' && (!i.date || i.date.slice(0, 10) <= day)).map((f) => ({ id: f.id, title: `${f.data.action || 'Check in with'} ${f.title}`, at: f.data.time || null, every: f.data.every }));
    const sessions = items.flatMap((i) => (i.data.sessions || []).filter((x) => x.start && x.start.slice(0, 10) === day).map((x) => ({ item: i.id, title: 'Work: ' + i.title, ...x })));
    const prepFor = new Map();
    for (const t of items) if (t.kind === 'task' && t.data.before && !isDone(t)) (prepFor.get(t.data.before) || prepFor.set(t.data.before, []).get(t.data.before)).push(t.title);
    const cal = Object.entries(s).filter(([k]) => k.startsWith('pushcal:')).flatMap(([k, v]) => (v.events || []).filter((e) => e.start.slice(0, 10) === day).map((e) => ({ calendar: k.slice(8), ...e })));
    const gym = gymOn(s, day);
    return {
      now: localNow(tz),
      date: day,
      weekday: dowOf(day),
      items: on.sort((a, b) => (a.date || '').localeCompare(b.date || '')).map((i) => ({ ...slim(i), prep: prepFor.get(i.id) })),
      work_sessions: sessions,
      gym: gym && (gym.skipped ? 'skipped' : gym),
      friend_checkins: friends,
      calendar_events: cal,
      overdue: overdue.map(slim),
      note: 'Google/Outlook ICS calendars are only loaded in the app and are not included here.',
    };
  },
  async find_items(env, a) {
    let q = 'SELECT * FROM items';
    const kinds = a.kind ? String(a.kind).split(',').map((x) => x.trim()) : [];
    const b = [...kinds];
    if (kinds.length) q += ` WHERE kind IN (${kinds.map(() => '?').join(',')})`;
    q += ' ORDER BY (date IS NULL), date, created_at';
    const { results } = await env.DB.prepare(q).bind(...b).all();
    const t = a.query && a.query.toLowerCase();
    const out = results.map(parseRow).filter((i) =>
      (!a.status || i.status === a.status) &&
      (a.include_done || a.status || !isDone(i)) &&
      (!a.from || (i.date && i.date.slice(0, 10) >= a.from)) &&
      (!a.to || (i.date && i.date.slice(0, 10) <= a.to)) &&
      (!t || (i.title + ' ' + JSON.stringify(i.data)).toLowerCase().includes(t))
    );
    const lim = a.limit || 100;
    return { count: out.length, items: out.slice(0, lim).map(slim) };
  },
  async get_item(env, { id }) {
    return findOne(env, id);
  },
  async add_items(env, { items }) {
    if (!Array.isArray(items) || !items.length) throw new Error('items must be a non-empty array');
    const t = now();
    const made = items.map((it) => {
      if (!KINDS[it.kind]) throw new Error('Unknown kind ' + it.kind);
      const k = KINDS[it.kind];
      return { id: crypto.randomUUID(), kind: it.kind, title: it.title || '(untitled)', status: it.status ?? (k.statuses ? k.statuses[0] : null), date: it.date || null, data: it.data || {}, created_at: t, updated_at: t };
    });
    await env.DB.batch(made.map((i) => env.DB.prepare('INSERT INTO items (id,kind,title,status,date,data,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').bind(i.id, i.kind, i.title, i.status, i.date, JSON.stringify(i.data), i.created_at, i.updated_at)));
    return { added: made.map(slim) };
  },
  async update_item(env, a) {
    const c = await findOne(env, a.id);
    const data = { ...c.data, ...(a.data || {}) };
    for (const k of Object.keys(data)) if (data[k] === null) delete data[k];
    const n = { ...c, data, updated_at: now() };
    if (a.title !== undefined) n.title = a.title;
    if (a.status !== undefined) n.status = a.status;
    if (a.date !== undefined) n.date = a.date || null;
    await env.DB.prepare('UPDATE items SET title=?,status=?,date=?,data=?,updated_at=? WHERE id=?').bind(n.title, n.status ?? null, n.date, JSON.stringify(n.data), n.updated_at, c.id).run();
    return slim(n);
  },
  async delete_item(env, { id }) {
    const c = await findOne(env, id);
    await env.DB.prepare('DELETE FROM items WHERE id=?').bind(c.id).run();
    return { deleted: c.title, id: c.id };
  },
  async shopping_list(env) {
    const { results } = await env.DB.prepare("SELECT * FROM items WHERE kind IN ('shop','pantry')").all();
    const items = results.map(parseRow);
    const by = {};
    for (const i of items.filter((x) => x.kind === 'shop' && x.status !== 'bought')) {
      const st = i.data.store || 'Any store';
      const pr = i.data.priority || 'now';
      ((by[st] ||= {})[pr] ||= []).push({ id: i.id, title: i.title, qty: i.data.qty, notes: i.data.notes });
    }
    const pantry = items.filter((x) => x.kind === 'pantry' && x.status === 'in').map((i) => ({ id: i.id, title: i.title, qty: i.data.qty, use_by: i.date }));
    return { to_buy: by, pantry };
  },
  async get_settings(env, { keys }) {
    const s = await settingsOf(env);
    const out = {};
    for (const [k, v] of Object.entries(s)) if (!PRIVATE.has(k) && (!keys || keys.includes(k))) out[k] = k.startsWith('pushcal:') ? { updated: v.updated, events: (v.events || []).length } : v;
    return out;
  },
  async set_setting(env, { key, value }) {
    if (!key || PRIVATE.has(key) || key.startsWith('pushcal:')) throw new Error('That setting cannot be changed here');
    await env.DB.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(key, JSON.stringify(value)).run();
    return { ok: true, key };
  },
};

async function rpc(env, msg) {
  const { id, method, params = {} } = msg;
  const ok = (result) => ({ jsonrpc: '2.0', id, result });
  const err = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (id === undefined || id === null) return null; // notification
  switch (method) {
    case 'initialize':
      return ok({ protocolVersion: params.protocolVersion || PROTOCOL, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'life', version: '1.0.0' }, instructions: INSTRUCTIONS });
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: TOOLS });
    case 'tools/call': {
      const h = handlers[params.name];
      if (!h) return err(-32602, 'Unknown tool ' + params.name);
      try {
        const r = await h(env, params.arguments || {});
        return ok({ content: [{ type: 'text', text: JSON.stringify(r, null, 1) }] });
      } catch (e) {
        return ok({ content: [{ type: 'text', text: 'Error: ' + (e?.message || e) }], isError: true });
      }
    }
    case 'resources/list':
      return ok({ resources: [] });
    case 'prompts/list':
      return ok({ prompts: [] });
    default:
      return err(-32601, 'Method not found: ' + method);
  }
}

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, GET, DELETE, OPTIONS', 'access-control-expose-headers': 'mcp-session-id' };

export async function handleMcp(req, env) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method === 'GET') return new Response('Method not allowed', { status: 405, headers: { ...CORS, allow: 'POST' } });
  if (req.method === 'DELETE') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: CORS });
  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400, headers: CORS });
  }
  const batch = Array.isArray(body);
  const out = (await Promise.all((batch ? body : [body]).map((m) => rpc(env, m)))).filter(Boolean);
  if (!out.length) return new Response(null, { status: 202, headers: CORS });
  return Response.json(batch ? out : out[0], { headers: { ...CORS, 'mcp-session-id': 'life' } });
}
