// Life SDK: a tiny, dependency-free client for the Life API (browsers, Node 18+, Deno, Workers, Scriptable).
//   import { Life } from 'https://life.advayth.workers.dev/sdk.js';
//   const life = new Life({ url: 'https://life.advayth.workers.dev', token: process.env.LIFE_TOKEN });
//   await life.task('HW 12', '2026-12-08T21:00', { tags: ['school/CS 374'] });
//   await life.event('Gym', '2026-12-08T17:00', '2026-12-08T18:00', { rrule: 'FREQ=WEEKLY;BYDAY=MO,WE,FR' });
//   await life.info('Legs routine', '- Leg press 3x10', { tags: ['gym'] });
export class Life {
  constructor({ url = '', token } = {}) { this.url = url.replace(/\/$/, ''); this.token = token; }
  async req(path, { method = 'GET', body, query } = {}) {
    const qs = query ? '?' + new URLSearchParams(Object.entries(query).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)])) : '';
    const r = await fetch(`${this.url}/api/${path}${qs}`, {
      method,
      headers: { 'content-type': 'application/json', ...(this.token ? { authorization: `Bearer ${this.token}` } : { 'x-life': '1' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    const data = text ? JSON.parse(text) : null;
    if (!r.ok) throw new Error(`${r.status}: ${data?.error || text}`);
    return data;
  }
  // ---- items ----
  find(filter = {}) { return this.req('items', { query: filter }); }       // {kind, tag, q, from, to, open, done, due:'overdue', has, where, sort, limit}
  get(id) { return this.req(`items/${id}`); }                                // with rels spelled out
  create(item) { return this.req('items', { method: 'POST', body: item }); } // or an array
  update(id, patch) { return this.req(`items/${id}`, { method: 'PATCH', body: patch }); }
  remove(id) { return this.req(`items/${id}`, { method: 'DELETE' }); }
  done(ref, { undo = false, on } = {}) { return this.req(`items/${ref}/done`, { method: 'POST', body: { undo, on } }); } // ref: id or id@YYYY-MM-DD
  skip(id, on) { return this.update(id, { occ: { [on]: { skip: true } } }); }
  // ---- the three primitives ----
  task(title, due, o = {}) { return this.create({ ...o, kind: 'task', title, due }); }
  event(title, start, end, o = {}) { return this.create({ ...o, kind: 'event', title, start, end }); }
  info(title, body, o = {}) { return this.create({ ...o, kind: 'info', title, body }); }
  // ---- relations: before | during | after (task -> event), requires (task -> task), with | for (-> info) ----
  relate(from, to, type, occ) { return this.req('rels', { method: 'POST', body: { from, to, type, occ } }); }
  unrelate(id) { return this.req(`rels/${id}`, { method: 'DELETE' }); }
  rels(itemId) { return this.req('rels', { query: { item: itemId } }); }
  // ---- calendar ----
  range(from, to, filter = {}) { return this.req('range', { query: { from, to, ...filter } }); }
  day(date) { return this.req(`day${date ? '/' + date : ''}`); }
  // ---- tags, views, widgets, settings ----
  tags() { return this.req('tags'); }
  setTag(path, config) { return this.req(`tags/${path.split('/').map(encodeURIComponent).join('/')}`, { method: 'PUT', body: config }); }
  renameTag(from, to) { return this.req('tags/rename', { method: 'POST', body: { from, to } }); }
  views() { return this.req('views'); }
  widgets() { return this.req('widgets'); }
  saveWidget(w) { return w.id ? this.req(`widgets/${w.id}`, { method: 'PUT', body: w }) : this.req('widgets', { method: 'POST', body: w }); }
  all() { return this.req('all'); }
  settings() { return this.req('settings'); }
  setSetting(key, value) { return this.req(`settings/${encodeURIComponent(key)}`, { method: 'PUT', body: value }); }
}
export default Life;
