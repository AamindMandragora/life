# Life API (v3)

Base URL: `https://life.advayth.workers.dev/api`. Send `Authorization: Bearer <token>` (make one in Settings). CORS is open. Bodies are JSON.

## The three primitives

| kind    | what it is                    | required            |
|---------|-------------------------------|---------------------|
| `task`  | something that can be done    | `title`, `due`        |
| `event` | something that happens        | `title`, `start`, `end` (or `start` + `minutes`) |
| `info`  | something that just exists (a class, a recipe, a routine, a person) | `title`, `body` |

Everything else is optional:

- `body`: text (markdown) on any kind.
- `tags`: slash paths, e.g. `school/CS 374`. The first segment is a page in the app; deeper segments are sections of it. A filter on `school` matches `school/CS 374`.
- `fields`: free-form properties, e.g. `{"status": "applied", "location": "Siebel 1404", "kcal": 600}`. A tag page can declare typed fields (`PUT /tags/:path {fields: [...]}`).
- `rrule` (tasks and events): RFC 5545, e.g. `FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20270501`. DTSTART is `start` / `due`.
- `occ`: per-occurrence changes of a repeating item: `{"2026-12-22": {"skip": true}}`, `{"2026-12-22": {"start": "...", "end": "..."}}`, `{"2026-12-22": {"done_at": "..."}}`.
- `done_at`: when a task (or event) was done.

Dates are floating local time: `YYYY-MM-DD` (all day; an all-day event's `end` is inclusive) or `YYYY-MM-DDTHH:MM`.

```
item { id, kind, title, body, start, end, due, done_at, rrule, occ, fields, tags[], created_at, updated_at }
rel  { id, from_id, to_id, to_occ, type, created_at }
```

## Relations (from → to)

| type       | from → to      | reads                          |
|------------|----------------|--------------------------------|
| `before`   | task → event   | prereq: finish before the event |
| `during`   | task → event   | coreq: do it during the event (schedule task X during event Y). The task is then due when the event ends and moves with it; its own date is kept as `fields.deadline` and comes back when the link goes |
| `after`    | task → event   | postreq: do it after the event |
| `requires` | task → task    | task A requires task W first   |
| `with`     | any → info     | uses it (cook *with* recipe B) |
| `for`      | any → info     | done for it (homework *for* CS 374) |

Custom lowercase words are allowed between anything. `to_occ` (or `to: "id@YYYY-MM-DD"`) points at one occurrence of a repeating target.

## Endpoints

| Method | Path | |
|---|---|---|
| GET | `/all` | everything: items, rels, tags, views, widgets, settings, now |
| GET | `/items?kind=&tag=&q=&from=&to=&open=1&done=1&due=overdue&has=&where={json}&sort=&limit=` | filter; comma lists OR together; `sort` = date, -date, title, -updated or a field |
| POST | `/items` | one item, an array, or `{items: [...]}`. `rels: [{type, to, occ?}]` (this → to) or `[{type, from}]` (from → this). Items in one call can refer to each other by an `id` (8+ chars) they give themselves |
| GET | `/items/:id` | id or unique prefix; includes `rels` with the other item's title |
| PATCH | `/items/:id` | fields replace; `fields` merges (null deletes); `tags` replaces, `add_tags` / `remove_tags`; `occ` merges; `minutes` sets an event's end; `rels` adds. Moving `start` alone keeps the length |
| DELETE | `/items/:id` | also removes its relations |
| POST | `/items/:id/done` | `{undo?, on?}`; for a repeating item use `on` or `:id` = `id@YYYY-MM-DD` |
| GET | `/range?from=&to=&kind=&tag=` | every event occurrence and task due in the window, repeating items expanded: `{ref, id, occ, kind, title, start, end, due, all_day, done, repeats, tags, fields}` |
| GET | `/widget?tag=` | everything the phone widgets show in one reply: points, todo, events (two weeks), month counts, goals, habits, rewards, people (scoreboard), special days, pages; `tag` adds that page as `page` |
| GET | `/day/:date?` | events (with tasks before / during / after each), due, overdue |
| GET / POST | `/rels` (`?item=id`) | POST `{from, to, type, occ?}` |
| DELETE | `/rels/:id` | |
| GET | `/tags` | with counts and config |
| PUT | `/tags/:path` | `{label, color, order, private, archived, fields: [{key, label, type: text|number|date|select|check|url, options}]}` |
| POST | `/tags/rename` | `{from, to}`, nested tags move too |
| DELETE | `/tags/:path` | untags everything (items stay) |
| GET / POST | `/views` | saved views `{name, config: {layout: table|list|board, kind[], tag, q, show_done, sort, group, columns[]}}` |
| PUT / DELETE | `/views/:id` | |
| GET / POST | `/widgets` | `{name, code, config: {place: "home" | "tag:<path>", height}}` |
| PUT / DELETE | `/widgets/:id` | |
| GET | `/settings` · PUT `/settings/:key` | body is JSON. `tz`, `week_start` (0 Sun, 1 Mon), `clock` (12/24), `hide_done` |
| GET / POST | `/tokens` | `{scope: api|feed|mcp, label}`, returns the token once |
| PATCH | `/tokens/:id` | `{label}`: rename it |
| DELETE | `/tokens/:id` | |
| GET | `/export` · POST `/import` | backup and restore |

A tag with `archived: true` is put away: its items (even if they have other tags too), and everything nested under it, are left out of `/day`, `/range`, `/widget`, reminders, the calendar feed and what friends see. `/range?tag=` with the archived tag itself still lists them, `/items` still finds them, and nothing is deleted.

## Sharing

Friends see each other's items read-only. Items under a tag whose config has `private: true`, or with `fields.private`, are never shared.

| Method | Path | |
|---|---|---|
| PUT | `/me` | `{name, handle, color}`: the name friends see, your unique @handle (3-20 of a-z 0-9 _), and your color (#rrggbb: your highlight, and how friends see you) |
| GET | `/requests` | friend requests: `{incoming, outgoing}` |
| POST | `/requests` | `{handle}`: ask someone to be friends (if they already asked you, you're friends now) |
| POST | `/requests/:id/accept` | accept a request |
| DELETE | `/requests/:id` | decline one sent to you, or cancel one you sent |
| GET | `/shares` | pages and views you shared (`out`) and ones shared with you (`in`) |
| POST | `/shares` | `{kind: "tag" \| "view", ref, to}`: share a page (tag path) or saved view (id) read-only with a friend (id or @handle) |
| GET | `/shares/:id` | what's in a share: `{share, items, rels, tags, config}` |
| DELETE | `/shares/:id` | stop sharing (owner) or remove it from your sidebar (recipient) |
| POST | `/invites` | a one-time invite link for someone not on Life yet (7 days): `{code, url}` |
| GET / POST | `/join/:code` | no auth: see who invited you / `{name}` makes an account and returns its `token` |
| POST | `/invites/:code/accept` | signed in: become friends |
| GET | `/friends` · `/friends/:id` | friends / one friend's shareable items, rels and tags |
| DELETE | `/friends/:id` | stop sharing (both ways) |
| GET | `/together` | you and every friend with their shareable items, for dashboards |
| POST | `/login-link` | a 15-minute code: open `/auth/google?link=<code>` to attach a Google login to this account |

Also: `GET /cal/<feed token>.ics` (calendar feed), `POST /mcp/<mcp token>` (MCP for Claude and other agents).

## Widgets

A widget is an HTML document with a `<script>`. The app runs it in a sandboxed frame (no access to your token or cookies) and gives it a `life` object that talks to the app:

```js
await life.items({ kind: 'task', tag: 'gym', open: true })   // same filter as GET /items
await life.range('2026-12-14', '2026-12-20', { kind: 'event' })
await life.today()                                            // 'YYYY-MM-DD'
await life.get(id); await life.create(item); await life.update(id, patch)
await life.done(ref); await life.done(ref, true)             // undo
await life.relate(from, to, 'with')
life.open(id); life.newItem({ kind: 'task', tags: ['gym'] })  // open the editor
await life.setting('key'); await life.save('key', value)      // widget storage
await life.together()                                         // you + friends: [{id, name, me, items}]
life.on('change', redraw)                                     // data changed anywhere
```

Make and edit them in the app under Widgets (live preview), or with `POST /widgets`. For a widget outside the app (a phone home-screen script, a desktop bar), use the REST API with a token, or the SDK:

```js
import { Life } from 'https://life.advayth.workers.dev/sdk.js';
const life = new Life({ url: 'https://life.advayth.workers.dev', token: TOKEN });
const cs374 = await life.info('CS 374', 'Algorithms. Siebel 1404, TR 11:00.', { tags: ['school/CS 374'] });
const lec = await life.event('CS 374 lecture', '2027-01-19T11:00', '2027-01-19T12:15', { rrule: 'FREQ=WEEKLY;BYDAY=TU,TH', tags: ['school/CS 374'], rels: [{ type: 'for', to: cs374.id }] });
await life.task('HW 1', '2027-01-26T21:00', { tags: ['school/CS 374'], rels: [{ type: 'for', to: cs374.id }, { type: 'before', to: lec.id + '@2027-01-26' }] });
const week = await life.range('2027-01-18', '2027-01-24');
```

## Points, habits and rewards

Scores are computed on the server from its own clock and kept in an append-only ledger. Clients can't set completion times (`done_at` in a request just means "done now").

- A finished task earns `fields.points` (default 1, 0–10).
  - **Unplanned** (created less than an hour before it was finished): 0.
  - **Late** (after its due date/time): half.
  - **Early** (a day or more before it's due, and created at least a day ahead): +50%.
  - **Extra** (beyond a habit's target for that day/week): +50%.
- Undoing a completion voids its entry; friends can **dispute** an entry for 3 days, which holds its points until they withdraw.
- A **habit** is `{name, tag?, query?, target, period: "day"|"week", stake}`. Tasks under the tag (and/or with the word in the title) count. When a period closes short, you lose `stake` per missing completion and the streak breaks. The period a habit is created in is free. Changing its target, period, tag or word restarts it.
- A **goal** is `{name, tags[], query?, why?, levels[]}`: a big aim over some tags (and/or a word in titles). Points from matching tasks, minus stakes lost on habits under its tags, are its score; level n to n+1 takes 5n points. `levels` optionally names the levels in order.
- A **reward** is `{name, cost?, habit_id?, streak?}`. Claiming spends `cost` points; a streak reward can be claimed once per streak. Friends get a push when you claim one.
- Level n takes 10 + 20 + … + 10n lifetime points.

| | |
|---|---|
| `GET /api/progress` | balance, week, today_points, lifetime, level, habits (count, target, streak, best, at_risk), rewards (can_claim), recent ledger, per_day |
| `GET/POST /api/goals`, `PUT/DELETE /api/goals/:id` | `progress.goals` adds score, level, level_name, level_progress, level_needs, week, habits |
| `GET/POST /api/habits`, `PUT/DELETE /api/habits/:id` | |
| `GET/POST /api/rewards`, `PUT/DELETE /api/rewards/:id`, `POST /api/rewards/:id/claim` | |
| `POST /api/friends/:id/dispute` `{entry, on?}` | `on: false` withdraws |

`GET /api/together` includes each person's `progress` (private items show as "Something private"). `PUT /api/me` also takes `color` (`#rrggbb`, or null).

MCP tools: `get_progress`, `save_goal`, `delete_goal`, `save_habit`, `delete_habit`, `save_reward`, `delete_reward`, `claim_reward`, `dispute_completion`; `get_scoreboard` is points-based.

## MCP

`POST /mcp` with `Authorization: Bearer <api or mcp token>` (or the token in the path: `/mcp/<mcp token>`). Tools are named verb_noun and share argument names: `id`, `occurrence` (YYYY-MM-DD, for one occurrence of a repeating item), `from`/`to`, `tag`, `query`, `friend` (id or @handle). Every item comes back in one shape: `{id, kind, title, due | start/end, done, repeats, tags, fields, body, links}`. Results are in `structuredContent` too.

| Tool | |
|---|---|
| get_day | the day at a glance, and the current date/time |
| get_schedule | events and tasks due in a window (optionally a friend's) |
| search_items | by kind, tag, query, window, status (open / done / overdue) |
| get_item | one item with its links |
| create_items | one or more items; `ref` + `links` link items in the same call |
| update_item | change fields, tags, single occurrences, add links |
| complete_item | done / undo (pass occurrence for repeating items) |
| delete_item | delete |
| link_items / unlink_items | before, during, after, requires, with, for |
| list_tags / configure_tag | tag pages: label, color, order, private, typed fields |
| list_friends / add_friend / answer_friend_request / remove_friend | friends by @handle |
| get_scoreboard | you and friends: done today / this week, streaks, per day |
| list_widgets / save_widget | widgets |
