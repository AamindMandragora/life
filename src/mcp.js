// MCP server for Life (Streamable HTTP, JSON responses). One naming scheme: verb_noun.
// Every tool takes the same argument names (id, occurrence, from, to, tag, query) and returns items in one shape.
import * as db from './store.js';
import { dayView, rangeRows, itemDetail, localNow } from './api.js';
import { friendsOf, requestsOf, requestFriend, acceptFriend, dropRequest, unfriend, resolveFriend, shareable, handleOf, ensureHandle, userName } from './social.js';
import { REL, addDay, splitRef, liveItems } from '../public/core.js';
import { forFriend, progress, saveGoal, deleteGoal, saveHabit, deleteHabit, saveReward, deleteReward, claimReward, dispute } from './game.js';

const PROTOCOL = '2025-06-18';
const INSTRUCTIONS = `Life is a shared planner. Everything is an item of one of three kinds:
- task: something to do. Required: title, due.
- event: something that happens. Required: title, start, end (or start + minutes).
- info: something that exists (a class, a recipe, a routine, a person). Required: title, body.
Dates are local time: "YYYY-MM-DD" (all day) or "YYYY-MM-DDTHH:MM". Call get_day first to learn today's date.
Optional on any item: body (notes), tags (slash paths like "school/CS 374"; the first part is a page in the app), fields (any properties, e.g. {"location": "Siebel 1404"}), rrule (repeat rule, e.g. "FREQ=WEEKLY;BYDAY=TU,TH").
Links between items (from -> to): ${Object.entries(REL).map(([k, v]) => `${k} = ${v.from} ${v.reads} ${v.to}`).join('; ')}.
Work blocks: to plan time for a task, create an event for it and link the task "during" it. The task then becomes due when the event ends and moves with it; its real due date is kept in fields.deadline (restored if the link is removed). Put blocks before the deadline and in free time.
Repeating items: get_schedule returns one row per occurrence with occurrence = "YYYY-MM-DD"; pass that occurrence to complete_item, update_item (occurrences) or link_items to act on just that one.
Points: a finished task earns fields.points (default 1, max 10). Only tasks planned at least an hour ahead score; late = half; a day early (planned a day ahead) = +50%; beyond a habit's target = +50%. Habits are targets like "gym 3x/week"; missing one costs points and breaks its streak. Use get_progress to see where things stand.
Ids accept a unique prefix of 8+ characters. Friends are people who share with each other: their items are read-only (get_schedule with friend, get_scoreboard).`;

// ---------- schemas ----------
const O = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const str = (description) => ({ type: 'string', ...(description ? { description } : {}) });
const DATE = str('YYYY-MM-DD or YYYY-MM-DDTHH:MM');
const DAY = str('YYYY-MM-DD');
const strs = (description) => ({ type: 'array', items: { type: 'string' }, ...(description ? { description } : {}) });
const LINK = O({ type: { type: 'string', description: Object.keys(REL).join(' | ') }, to: str('id of the other item (this item -> to)'), from: str('id of the other item (from -> this item)'), occurrence: DAY }, ['type']);
const ITEM_FIELDS = {
  title: str(), due: { ...DATE, description: 'task: when it is due' }, start: { ...DATE, description: 'event: start' }, end: { ...DATE, description: 'event: end (all-day end is inclusive)' },
  minutes: { type: 'number', description: 'event: length, instead of end' }, body: str('notes / text (required for info)'), tags: strs('slash paths, e.g. ["school/CS 374"]'),
  fields: { type: 'object', description: 'free-form properties; null removes one' }, rrule: str('repeat rule, e.g. FREQ=WEEKLY;BYDAY=MO,WE'),
};
const NEW_ITEM = O({ kind: { type: 'string', enum: ['task', 'event', 'info'] }, ...ITEM_FIELDS, links: { type: 'array', items: LINK }, ref: str('optional temporary id (8+ chars) other items in the same call can link to') }, ['kind', 'title']);
const RO = { readOnlyHint: true, openWorldHint: false };
const W = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const D = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

const TOOLS = [
  ['get_day', 'Get day', RO, 'One day at a glance: events (with the tasks to do before, during and after each), tasks due, and overdue tasks. Also returns the current date and time. Call this first.', O({ date: DAY })],
  ['get_schedule', 'Get schedule', RO, "Every event and task due between from and to, with repeating items expanded into occurrences. Pass friend (id or @handle) to see a friend's schedule instead of yours.", O({ from: DAY, to: DAY, kind: str('task | event'), tag: str(), friend: str() }, ['from'])],
  ['search_items', 'Search items', RO, 'Find items by kind, tag (includes nested tags), text, date window or status. Sorted by date unless sort is given.', O({ kind: str('task | event | info (comma list)'), tag: str(), query: str('words in title, body or fields'), from: DAY, to: DAY, status: { type: 'string', enum: ['open', 'done', 'overdue', 'any'], description: 'default any' }, sort: str('date | -date | title | -updated | <field>'), limit: { type: 'number' } })],
  ['get_item', 'Get item', RO, 'One item with everything linked to it (both directions, with titles).', O({ id: str() }, ['id'])],
  ['create_items', 'Create items', W, 'Create one or more items. Items can link to existing items by id, or to each other in the same call by giving one a ref and using it as the other\'s link target.', O({ items: { type: 'array', items: NEW_ITEM, minItems: 1 } }, ['items'])],
  ['update_item', 'Update item', W, 'Change an item. Given fields replace the old ones; fields merges (null removes a key); add_tags/remove_tags edit tags; occurrences changes single occurrences of a repeating item ({"2026-12-22": {"skip": true}} or {"start": ..., "end": ...}; {"2026-12-22": null} undoes a skip or any other change to that one); links adds links. Moving start alone keeps an event\'s length.', O({ id: str(), kind: { type: 'string', enum: ['task', 'event', 'info'] }, ...ITEM_FIELDS, add_tags: strs(), remove_tags: strs(), occurrences: { type: 'object' }, links: { type: 'array', items: LINK } }, ['id'])],
  ['complete_item', 'Complete item', W, 'Mark a task (or event) done, or undo it. For a repeating item, pass the occurrence (YYYY-MM-DD).', O({ id: str(), occurrence: DAY, undo: { type: 'boolean' } }, ['id'])],
  ['delete_item', 'Delete item', D, 'Delete an item and its links. Cannot be undone.', O({ id: str() }, ['id'])],
  ['link_items', 'Link items', W, `Link two items, from -> to. Types: ${Object.entries(REL).map(([k, v]) => `${k} (${v.from} -> ${v.to})`).join(', ')}. occurrence targets one occurrence of a repeating "to".`, O({ from: str(), to: str(), type: str(Object.keys(REL).join(' | ')), occurrence: DAY }, ['from', 'to', 'type'])],
  ['unlink_items', 'Unlink items', D, 'Remove a link by its id (get_item lists them).', O({ link_id: str() }, ['link_id'])],
  ['list_tags', 'List tags', RO, 'Every tag with its item count and page settings.', O({})],
  ['configure_tag', 'Configure tag', W, 'Set a tag page\'s settings: label, color (#hex), order, private (hide from friends), archived (true puts the page away: its items leave the schedule, reminders and widgets but are kept; false brings it back), fields (typed properties items under it get: [{key, label, type: text|number|date|select|check|url, options}]).', O({ tag: str(), label: str(), color: str(), order: { type: 'number' }, private: { type: 'boolean' }, archived: { type: 'boolean' }, fields: { type: 'array', items: { type: 'object' } } }, ['tag'])],
  ['list_friends', 'List friends', RO, 'Your @handle, your friends, and friend requests waiting on you or on them.', O({})],
  ['add_friend', 'Add friend', W, 'Send a friend request to an @handle (or accept theirs if they already asked).', O({ handle: str() }, ['handle'])],
  ['answer_friend_request', 'Answer friend request', W, 'Accept or decline a request someone sent you (or cancel one you sent).', O({ friend: str('id or @handle'), accept: { type: 'boolean' } }, ['friend', 'accept'])],
  ['remove_friend', 'Remove friend', D, 'Stop sharing with a friend (both ways).', O({ friend: str('id or @handle') }, ['friend'])],
  ['get_scoreboard', 'Get scoreboard', RO, 'You and your friends side by side: points this week and today, level, each habit (count, target, streak, at risk) and recent points (with entry ids for dispute_completion).', O({})],
  ['get_progress', 'Get progress', RO, 'Points (balance, this week, today, lifetime, level), every habit with this period\'s count, streak and best, rewards with whether they can be claimed, and the recent points history.', O({})],
  ['save_goal', 'Save goal', W, 'Create (no id) or change a big goal (get an internship, lose weight). tags = the tags its work lives under (and/or query = a word in task titles); every point from matching tasks, and stakes lost on habits under those tags, counts toward its own score and level (level n -> n+1 takes 5n points). levels = optional level names in order; why = optional reason.', O({ id: str(), name: str(), tags: { type: 'array', items: { type: 'string' } }, query: str(), why: str(), levels: { type: 'array', items: { type: 'string' } } }, ['name'])],
  ['delete_goal', 'Delete goal', D, 'Drop a big goal (points stay).', O({ id: str() }, ['id'])],
  ['save_habit', 'Save habit', W, 'Create (no id) or change a habit: a target number of tasks per day or week, counted from tasks under a tag (and/or with a word in the title). stake = points lost per missing completion when a period ends short (default 1). Changing the target, period, tag or word restarts the habit.', O({ id: str(), name: str(), tag: str(), query: str('word that must be in the task title'), target: { type: 'number' }, period: { type: 'string', enum: ['day', 'week'] }, stake: { type: 'number' } }, ['name', 'target', 'period'])],
  ['delete_habit', 'Delete habit', D, 'Stop tracking a habit (its history stays in the points log).', O({ id: str() }, ['id'])],
  ['save_reward', 'Save reward', W, 'Create (no id) or change a reward: cost in points, and/or a streak length on a habit (habit_id + streak). Claiming spends the points.', O({ id: str(), name: str(), cost: { type: 'number' }, habit_id: str(), streak: { type: 'number' }, note: str() }, ['name'])],
  ['delete_reward', 'Delete reward', D, 'Remove a reward.', O({ id: str() }, ['id'])],
  ['claim_reward', 'Claim reward', W, 'Claim a reward that is unlocked (spends its points; friends are notified). Only do this when the user says they are taking it.', O({ id: str() }, ['id'])],
  ['dispute_completion', 'Dispute completion', W, "Put a friend's completion on hold (within 3 days), or withdraw your dispute with on=false. entry is the ledger id from get_scoreboard or the friend's progress.", O({ friend: str('id or @handle'), entry: str(), on: { type: 'boolean' } }, ['friend', 'entry'])],
  ['list_widgets', 'List widgets', RO, 'Widgets (small HTML programs shown on pages), with their code.', O({})],
  ['save_widget', 'Save widget', W, 'Create (no id) or replace a widget. code is an HTML document with a <script>; inside, the global life has items(filter), range(from, to, filter), today(), get(id), create(item), update(id, patch), done(ref, undo), together(), on("change", fn). place: "home" or "tag:<name>".', O({ id: str(), name: str(), code: str(), place: str(), height: { type: 'number' } }, ['name', 'code'])],
].map(([name, title, annotations, description, inputSchema]) => ({ name, title, description, inputSchema, annotations: { title, ...annotations } }));

// ---------- one item shape everywhere ----------
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length) && !(typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length)));
const shape = (x) => clean({ id: x.id, kind: x.kind, title: x.title, due: x.due, start: x.start, end: x.end, done: x.kind !== 'info' ? !!x.done_at : undefined, repeats: x.rrule || undefined, tags: x.tags, fields: x.fields, body: x.body, occurrences: x.occ, links: x.rels?.map?.((r) => (r.other ? clean({ link_id: r.id, type: r.type, direction: r.direction, reads: r.reads, other: r.other, occurrence: r.occ }) : clean({ link_id: r.id, type: r.type, from: r.from_id, to: r.to_id, occurrence: r.to_occ }))) });
const row = (r) => clean({ id: r.id, occurrence: r.occ, kind: r.kind, title: r.title, start: r.start, end: r.end, due: r.due, all_day: r.all_day || undefined, done: r.done, repeats: r.repeats || undefined, tags: r.tags, fields: r.fields });
const toLinks = (links) => (links || []).map((l) => ({ type: l.type, to: l.to, from: l.from, occ: l.occurrence || l.occ }));
const toPatch = ({ id, occurrences, links, ...p }) => ({ ...p, ...(occurrences ? { occ: occurrences } : {}), ...(links ? { rels: toLinks(links) } : {}) });
const today = async (env, uid) => (await localNow(env, uid)).slice(0, 10);

const handlers = {
  async get_day(env, uid, { date }) {
    const all = await db.loadAll(env, uid);
    const nowL = await localNow(env, uid, all.settings);
    const d = dayView(all, date || nowL.slice(0, 10), nowL);
    return { date: d.date, now: d.now, events: d.events.map((e) => ({ ...row(e), before: e.before, during: e.during, after: e.after })), due: d.due.map(row), overdue: d.overdue };
  },
  async get_schedule(env, uid, a) {
    let all, who = 'you';
    if (a.friend) { const f = await resolveFriend(env, uid, a.friend); all = shareable(await db.loadAll(env, f)); who = await userName(env, f); }
    else all = await db.loadAll(env, uid);
    const items = liveItems(all.items, all.tags, a.tag);
    const rows = rangeRows(items, a.from, a.to || addDay(a.from, 6), a).map(row);
    return { who, from: a.from, to: a.to || addDay(a.from, 6), count: rows.length, items: rows };
  },
  async search_items(env, uid, a) {
    const st = a.status || 'any';
    const f = { kind: a.kind, tag: a.tag, q: a.query, from: a.from, to: a.to, sort: a.sort, open: st === 'open' || undefined, done: st === 'done' || undefined, due: st === 'overdue' ? 'overdue' : undefined };
    const out = await db.listItems(env, uid, f, await today(env, uid));
    const limit = a.limit || 50;
    return { count: out.length, items: out.slice(0, limit).map(shape), ...(out.length > limit ? { more: out.length - limit } : {}) };
  },
  async get_item(env, uid, { id }) { return { item: shape(await itemDetail(env, uid, id)) }; },
  async create_items(env, uid, { items }) {
    if (!Array.isArray(items) || !items.length) throw new Error('items must be a non-empty array');
    // refs are temporary names for linking within this call; real ids are always generated.
    const ids = new Map(items.filter((x) => x.ref).map((x) => [x.ref, crypto.randomUUID()]));
    const re = (v) => (v && ids.has(v) ? ids.get(v) : v);
    const made = await db.createItems(env, uid, items.map(({ ref, links, ...x }) => ({ ...x, id: ids.get(ref), rels: toLinks(links).map((l) => ({ ...l, to: re(l.to), from: re(l.from) })) })));
    return { created: made.length, items: made.map(shape) };
  },
  async update_item(env, uid, a) { return { item: shape(await db.updateItem(env, uid, a.id, toPatch(a))) }; },
  async complete_item(env, uid, { id, occurrence, undo }) {
    const ref = splitRef(id, occurrence);
    return { item: shape(await db.completeItem(env, uid, ref.id, { on: ref.occ, undo })) };
  },
  async delete_item(env, uid, { id }) { return db.deleteItem(env, uid, id); },
  async link_items(env, uid, a) { const r = await db.addRel(env, uid, { from: a.from, to: a.to, occ: a.occurrence, type: a.type }); return { link: clean({ link_id: r.id, type: r.type, from: r.from_id, to: r.to_id, occurrence: r.to_occ }) }; },
  async unlink_items(env, uid, { link_id }) { return db.deleteRel(env, uid, link_id); },
  async list_tags(env, uid) { return { tags: await db.listTags(env, uid) }; },
  async configure_tag(env, uid, { tag, ...cfg }) {
    const cur = (await db.listTags(env, uid))[tag] || {};
    const { count, ...base } = cur;
    return db.putTag(env, uid, tag, clean({ ...base, ...cfg }));
  },
  async list_friends(env, uid) { return { you: { handle: await ensureHandle(env, uid), name: await userName(env, uid) }, friends: await friendsOf(env, uid), requests: await requestsOf(env, uid) }; },
  async add_friend(env, uid, { handle }) { return requestFriend(env, uid, handle); },
  async answer_friend_request(env, uid, { friend, accept }) {
    const r = await requestsOf(env, uid);
    const key = String(friend).replace(/^@/, '').toLowerCase();
    const p = [...r.incoming, ...r.outgoing].find((x) => x.id === friend || x.handle === key);
    if (!p) throw new Error(`No friend request with ${friend}`);
    if (accept && !r.incoming.some((x) => x.id === p.id)) throw new Error('You sent that request; they have to accept it');
    return accept ? acceptFriend(env, uid, p.id) : dropRequest(env, uid, p.id);
  },
  async remove_friend(env, uid, { friend }) { return unfriend(env, uid, await resolveFriend(env, uid, friend)); },
  async get_scoreboard(env, uid) {
    const ids = [uid, ...(await friendIds(env, uid))];
    return { people: await Promise.all(ids.map(async (p) => {
      const all = await db.loadAll(env, p);
      const priv = Object.entries(all.tags || {}).filter(([, c]) => c?.private).map(([t]) => t);
      const pr = p === uid ? await progress(env, p) : forFriend(await progress(env, p), priv);
      return { id: p, me: p === uid, name: await userName(env, p), handle: await handleOf(env, p), points_this_week: pr.week, points_today: pr.today_points, level: pr.level, goals: (pr.goals || []).map((g) => ({ name: g.name, level: g.level, level_name: g.level_name, week: g.week, score: g.score })), habits: pr.habits.map((h) => ({ name: h.name, count: h.count, target: h.target, period: h.period, streak: h.streak, at_risk: h.at_risk })), recent: pr.recent.slice(0, 15).map((e) => ({ entry: e.id, kind: e.kind, title: e.title, points: e.points, status: e.status, at: e.at, why: e.detail?.reasons })) };
    })) };
  },
  async get_progress(env, uid) { return progress(env, uid); },
  async save_goal(env, uid, { id, ...g }) { return { goal: await saveGoal(env, uid, id || null, g) }; },
  async delete_goal(env, uid, { id }) { return deleteGoal(env, uid, id); },
  async save_habit(env, uid, { id, ...h }) { return { habit: await saveHabit(env, uid, id || null, h) }; },
  async delete_habit(env, uid, { id }) { return deleteHabit(env, uid, id); },
  async save_reward(env, uid, { id, ...r }) { return { reward: await saveReward(env, uid, id || null, r) }; },
  async delete_reward(env, uid, { id }) { return deleteReward(env, uid, id); },
  async claim_reward(env, uid, { id }) { return claimReward(env, uid, id); },
  async dispute_completion(env, uid, a) { return dispute(env, uid, await resolveFriend(env, uid, a.friend), a.entry, a.on !== false); },
  async list_widgets(env, uid) { return { widgets: (await db.loadAll(env, uid)).widgets.map((w) => ({ id: w.id, name: w.name, place: w.config?.place || 'home', height: w.config?.height, code: w.code })) }; },
  async save_widget(env, uid, w) { const r = await db.saveWidget(env, uid, w.id || null, { name: w.name, code: w.code, config: clean({ place: w.place || 'home', height: w.height }) }); return { widget: { id: r.id, name: r.name } }; },
};

async function rpc(env, uid, msg) {
  const { id, method, params = {} } = msg || {};
  const ok = (result) => ({ jsonrpc: '2.0', id, result });
  const err = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (id === undefined || id === null) return null; // notifications (e.g. notifications/initialized)
  switch (method) {
    case 'initialize': return ok({ protocolVersion: params.protocolVersion || PROTOCOL, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'life', title: 'Life', version: '3.1.0' }, instructions: INSTRUCTIONS });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: TOOLS });
    case 'tools/call': {
      const h = handlers[params.name];
      if (!h) return err(-32602, `Unknown tool ${params.name}. Tools: ${TOOLS.map((t) => t.name).join(', ')}`);
      try {
        const result = await h(env, uid, params.arguments || {});
        return ok({ content: [{ type: 'text', text: JSON.stringify(result, null, 1) }], structuredContent: result && typeof result === 'object' && !Array.isArray(result) ? result : { result } });
      } catch (e) { return ok({ content: [{ type: 'text', text: String(e?.message || e).replace(/^Error:\s*/, '') }], isError: true }); }
    }
    case 'resources/list': return ok({ resources: [] });
    case 'prompts/list': return ok({ prompts: [] });
    default: return err(-32601, 'Method not found: ' + method);
  }
}

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, GET, DELETE, OPTIONS', 'access-control-expose-headers': 'mcp-session-id' };
export async function handleMcp(req, env, uid) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method === 'DELETE') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { ...CORS, allow: 'POST' } });
  let body;
  try { body = await req.json(); } catch { return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400, headers: CORS }); }
  const batch = Array.isArray(body);
  const out = (await Promise.all((batch ? body : [body]).map((m) => rpc(env, uid, m)))).filter(Boolean);
  if (!out.length) return new Response(null, { status: 202, headers: CORS });
  return Response.json(batch ? out : out[0], { headers: { ...CORS, 'mcp-session-id': 'life' } });
}
export const MCP_TOOLS = TOOLS;
