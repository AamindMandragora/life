// Fixtures the click-through tests expect. Run against a fresh local database.
const BASE = process.env.BASE || 'http://localhost:8787';
const TOK = process.env.LIFE_TOKEN;
const post = (path, body) => fetch(BASE + '/api/' + path, { method: path === 'me' ? 'PUT' : 'POST', headers: { authorization: 'Bearer ' + TOK, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
await post('me', { name: 'Tester', handle: 'tester' });
console.log(await post('items', [
  { kind: 'task', title: 'Buy groceries', due: '2026-12-18', tags: ['food'] },
  { kind: 'task', title: 'Final exam review', due: '2026-12-17' },
  { kind: 'event', title: 'Interview: Acme', start: '2026-12-22T14:00', end: '2026-12-22T15:00', tags: ['jobs'] },
  { kind: 'info', title: 'Legs routine', body: 'Squats', tags: ['gym'] },
  { kind: 'task', title: 'Apply to Acme', due: '2026-12-20', tags: ['jobs'], fields: { status: 'wishlist' } },
  { kind: 'task', title: 'HW 12', due: '2026-12-21T21:00', tags: ['school/CS 374'] },
  { kind: 'event', title: 'Gym', start: '2026-12-19T17:00', minutes: 60, tags: ['gym'] },
]).then((r) => r.length + ' items'));
