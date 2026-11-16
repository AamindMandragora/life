# Life API (v2)

Base URL: `https://life-v2.advayth.workers.dev/api/v2`.

Send `Authorization: Bearer <token>` with every request. Use `APP_TOKEN`, or make a personal token in Settings → Build your own tools (or `POST /tokens`). CORS is open, so pages on other sites can call the API with a bearer token. All bodies are JSON.

## Model

```
entry  { id, type, form, title, status, date, minutes, rrule, notes, data, tags[], created_at, updated_at }
link   { id, from_id, to_id, type, offset_min, data }
```

**type** is one of:

- `thing`: a concept (recipe, person, course, project, place...)
- `task`: to do, maybe with a due date
- `event`: at a time
- `log`: a record of something that happened

**form** is an optional field preset: `assignment`, `application`, `shop`, `interview`, `chat`, `class`, `gym`, `session`, `course`, `project`, `person`, `startup`, `friend`, `goal`, `pantry`, `meal`, `place`, `plan`, `food`, `lift`, `weigh`. `GET /forms` lists each one's statuses and fields. Omit form for a plain entry.

**Dates** are floating local time: `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM`.

| type   | `date` means |
|--------|--------------|
| event  | start        |
| task   | due          |
| thing  | next step    |
| log    | when         |

**minutes** is the length.

**rrule** (events only) is RFC 5545: `FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20261209`. DTSTART is `date`.

**data.occ** holds per-occurrence changes: `{"2026-11-19": {"skip": true}}` or `{"2026-11-19": {"start": "2026-11-19T18:00", "done": true}}`.

**tags** are slash paths. `school` matches `school/CS 374`.

**Link types**:

| type         | meaning |
|--------------|---------|
| `before`     | prep task → event or thing |
| `during`     | done during the target |
| `after`      | follows the target |
| `part-of`    | assignment → course, task → project |
| `about`      | food log → recipe, chat → person |
| `session-of` | work-session event → task |

Custom link types are allowed.

## Endpoints

| Method | Path | |
|---|---|---|
| GET | `/all` | everything (entries, links, tags, settings, forms) in one call |
| GET | `/entries?type=&form=&tag=&status=&from=&to=&q=&open=1&limit=` | filter; comma-separated values OR together |
| POST | `/entries` | one entry, an array, or `{entries:[...]}`. `links: [{type, to}]` links the new entry. Default tags come from the form |
| GET | `/entries/:id` | id or a unique prefix (8+ chars); includes `links` |
| PATCH | `/entries/:id` | fields replace; `data` merges (null deletes); `tags` replaces; `add_tags`/`remove_tags`; `occ` merges per occurrence; `links` adds |
| DELETE | `/entries/:id?cascade=before` | also deletes its work sessions; `cascade=before` deletes prep tasks too |
| POST | `/entries/:id/done` | `{on: "YYYY-MM-DD"}` for a recurring event, `{undo: true}` to reopen |
| GET/POST | `/links` (`?entry=id`) | POST `{from, to, type, offset_min}` |
| DELETE | `/links/:id` | |
| GET | `/tags` | with counts and area config |
| PUT | `/tags/:path` | config `{label, color, icon, tile, order, widgets}`; `tile: true` puts it on the home screen |
| POST | `/tags/rename` | `{from, to}`, moves nested tags too |
| DELETE | `/tags/:path` | untags everything (entries stay) |
| GET | `/day/:date?` | agenda: events (recurring expanded), due, overdue, friend check-ins, pushed calendars, calories |
| GET | `/calories/:date?` | kcal, protein, carbs and fat vs targets, items, last 7 days, pace estimate |
| POST | `/food` | `{title, kcal, protein, carbs, fat}` or `{meal: id, servings}` |
| POST | `/quick` | `{text, form?, dry_run?}`, the quick-add language (below) |
| GET | `/forms` | field presets |
| GET | `/settings` | |
| PUT | `/settings/:key` | |
| GET/POST | `/tokens` | `{scope: api\|feed\|mcp, label}`, returns the token once |
| DELETE | `/tokens/:id` | |
| GET | `/export` | full JSON backup |
| POST | `/canvas-sync` | pull Canvas assignments now (needs `CANVAS_ICS`) |

Other surfaces:

- `GET /cal/<feed token>.ics`: the calendar feed.
- `POST /mcp/<mcp token>`: MCP.
- `POST /api/pushcal/<name>`: Apps Script calendar push.
- v1 endpoints (`/api/items`, `/api/bulk`, `/api/settings`, `/api/export`) still work with the old `{kind, data}` shape.

## Quick-add language

One line in. It infers type, form, dates, tags and links:

```
buy chicken                                   task/shop, food
HW 12 374 due dec 8 9pm                       task/assignment, part-of CS 374, school/CS 374
interview with Modular fri 2pm - bring resume event/interview + "before" task "Resume"
CS 374 review every tue thu 7pm               event/class, FREQ=WEEKLY;BYDAY=TU,TH
gym 5-6pm tomorrow                            event, 60 min
add GPU backend to cherimoya                  task, part-of cherimoya, projects
chicken bowl 600 kcal 45p 50c 15f             log/food with macros
weigh 231.4                                   log/weigh
call mom tonight #social                      task tagged social
```

## SDK

```js
import { Life } from 'https://life-v2.advayth.workers.dev/sdk.js';
const life = new Life({ url: 'https://life-v2.advayth.workers.dev', token: TOKEN });

await life.add('HW 12 374 due dec 8 9pm');
const [cherimoya] = await life.find({ form: 'project', q: 'cherimoya' });
const t = await life.task('GPU backend', { partOf: cherimoya.id, tags: ['projects'] });
await life.event('Work on GPU backend', '2026-11-21T14:00', { form: 'session', minutes: 120, data: {}, tags: ['projects'] })
  .then((s) => life.link(s.id, t.id, 'session-of'));
await life.eat('chicken bowl', { kcal: 600, protein: 45, carbs: 50, fat: 15 });
const today = await life.day();
await life.skip(gymEventId, '2026-11-19');
```

Methods:

- `find`, `get`, `create`, `createMany`, `update`, `remove`, `done`, `skip`
- `task`, `event`, `thing`, `log`
- `add` (the quick-add language)
- `link`, `unlink`, `links`
- `tags`, `setTag`, `renameTag`
- `day`, `calories`, `eat`
- `forms`, `all`, `settings`, `setSetting`

## Example: a tiny tool

```js
// Print what's due this week for one class.
import { Life } from './sdk.js';
const life = new Life({ url: process.env.LIFE_URL, token: process.env.LIFE_TOKEN });
for (const e of await life.find({ tag: 'school/CS 374', type: 'task', open: 1 })) console.log(e.date, e.title);
```
