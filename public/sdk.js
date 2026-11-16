// Life SDK: a tiny, dependency-free client for the Life v2 API. Works in browsers, Node 18+, Deno, Workers, Apps Script-like fetch environments.
//   import { Life } from 'https://life-v2.advayth.workers.dev/sdk.js';
//   const life = new Life({ url: 'https://life-v2.advayth.workers.dev', token: process.env.LIFE_TOKEN });
//   await life.add('HW 12 374 due dec 8 9pm');                 // quick-add language
//   await life.task('GPU backend', { partOf: cherimoyaId });    // primitives
//   await life.find({ tag: 'school/CS 374', open: true });
//   await life.eat('chicken bowl', { kcal: 600, protein: 45 });
export class Life {
  constructor({ url = '', token } = {}) {
    this.url = url.replace(/\/$/, '');
    this.token = token;
  }
  async req(path, { method = 'GET', body, query } = {}) {
    const qs = query ? '?' + new URLSearchParams(Object.entries(query).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)])) : '';
    const r = await fetch(`${this.url}/api/v2/${path}${qs}`, {
      method,
      headers: { 'content-type': 'application/json', ...(this.token ? { authorization: `Bearer ${this.token}` } : { 'x-life': '1' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    const data = text ? JSON.parse(text) : null;
    if (!r.ok) throw new Error(`${r.status}: ${data?.error || text}`);
    return data;
  }

  // ---- entries ----
  find(filter = {}) { return this.req('entries', { query: filter }); }           // {type, form, tag, status, from, to, q, open, limit}
  get(id) { return this.req(`entries/${id}`); }                                    // includes links
  create(entry) { return this.req('entries', { method: 'POST', body: entry }); }    // {type, form, title, date, minutes, rrule, notes, tags, data, links:[{type,to}]}
  createMany(entries) { return this.req('entries', { method: 'POST', body: entries }); }
  update(id, patch) { return this.req(`entries/${id}`, { method: 'PATCH', body: patch }); }
  remove(id, { cascadeBefore = false } = {}) { return this.req(`entries/${id}`, { method: 'DELETE', query: cascadeBefore ? { cascade: 'before' } : undefined }); }
  done(id, { on, undo } = {}) { return this.req(`entries/${id}/done`, { method: 'POST', body: { on, undo } }); }
  skip(id, on) { return this.update(id, { occ: { [on]: { skip: true } } }); }      // one occurrence of a recurring event

  // ---- primitives with sensible defaults ----
  task(title, o = {}) { return this.create(prim('task', title, o)); }
  event(title, start, o = {}) { return this.create(prim('event', title, { ...o, date: start })); }
  thing(title, o = {}) { return this.create(prim('thing', title, o)); }
  log(title, o = {}) { return this.create(prim('log', title, o)); }

  // ---- the quick-add language ----
  add(text, { form, dryRun } = {}) { return this.req('quick', { method: 'POST', body: { text, form, dry_run: dryRun } }); }

  // ---- relations, tags ----
  link(from, to, type = 'about', offsetMin) { return this.req('links', { method: 'POST', body: { from, to, type, offset_min: offsetMin } }); }
  unlink(linkId) { return this.req(`links/${linkId}`, { method: 'DELETE' }); }
  links(entryId) { return this.req('links', { query: { entry: entryId } }); }
  tags() { return this.req('tags'); }
  setTag(path, config) { return this.req(`tags/${path.split('/').map(encodeURIComponent).join('/')}`, { method: 'PUT', body: config }); }
  renameTag(from, to) { return this.req('tags/rename', { method: 'POST', body: { from, to } }); }

  // ---- views ----
  day(date) { return this.req(`day${date ? '/' + date : ''}`); }
  calories(date) { return this.req(`calories${date ? '/' + date : ''}`); }
  eat(title, { kcal, protein, carbs, fat, meal, servings, date, notes } = {}) { return this.req('food', { method: 'POST', body: { title, kcal, protein, carbs, fat, meal, servings, date, notes } }); }
  forms() { return this.req('forms'); }
  all() { return this.req('all'); }
  settings() { return this.req('settings'); }
  setSetting(key, value) { return this.req(`settings/${encodeURIComponent(key)}`, { method: 'PUT', body: value }); }
}

function prim(type, title, { form, date, due, minutes, rrule, notes, tags, data, partOf, before, about, status } = {}) {
  const links = [];
  if (partOf) links.push({ type: 'part-of', to: partOf });
  if (before) links.push({ type: 'before', to: before });
  if (about) links.push({ type: 'about', to: about });
  return { type, form, title, status, date: date || due, minutes, rrule, notes, tags, data, links };
}
export default Life;
