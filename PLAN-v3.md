# Life v3: plan

Mockups: `/mockups/` (home-a Brief, home-b Focus, home-c Rail). Nothing below is built yet.

## Primitives

Keep the four stored types. Show three in the app, and drop forms from the add flow.

- **Item**: one thing to do. No time means it is a task. A time means it is an event. A task can also carry a deadline time ("due by"). `task` and `event` stay separate in the database; the sheet converts between them when a time is added or removed.
- **Thing**: something that exists on its own (course, project, person, place, recipe).
- **Log**: a record (food, weigh-in, lift).

Forms stay as presets a category page can use (pipeline statuses, kcal fields). They never appear as a choice when adding.

## Relations: before, during, after

Only three link types remain, always "item to event" (or item to item).

| old link | becomes |
|---|---|
| `before`, `during`, `after` | unchanged. They place a task around an event. They are not deadlines: a task attached to an event does not have to be finished when the event ends. |
| `session-of` (work session for a task) | the task is `during` the session event |
| `part-of` (assignment to course, task to project) | a category tag: `school/CS 374`, `projects/cherimoya`. The course or project thing owns that tag path. |
| `about` (food log to recipe, chat to person) | `data.ref` on the entry (an id), not a link |

Migration is mechanical: rewrite `session-of` rows, turn each `part-of` into a tag on the child, move `about` into `data.ref`.

## Needs attention

One ranked list. An item appears if it matches a rule, and sorts by the time it needs you.

1. **Happening now**: an event in progress, or a task whose work session is running.
2. **Go**: an event with a place starting soon. Sort time is the leave-by time, not the start.
3. **Due today or overdue**: open tasks.
4. **At risk**: an assignment, or any task with a due date, that is not done and has no future work time scheduled (no upcoming event it is `during`). No estimate math. Window: due within 5 days.
5. Hidden: done items, tasks with a future work session, events with nothing to do before them.

Actions per row: Done, Plan time (offers the next free gaps and creates the session event), Open.

## Modules

A module is a web page in a sandboxed iframe. That is the whole system.

- Register by URL or by pasting HTML/CSS/JS (stored as a thing with `form: module`, source in `notes`, served from `/m/<id>`).
- Place it as a home tile (one status line plus an optional small frame) or as a category page.
- `<iframe sandbox="allow-scripts">` with no same-origin access. The module gets a scoped token through `postMessage` and uses the existing `sdk.js` and REST API. Scopes: read-only, or read and write limited to one tag.
- A tile's status line is whatever the module posts back: `{status: "1,600 kcal left"}`.
- The built-in gym, food and jobs panels become the first modules, so user modules and built-ins are the same kind of thing.

## Places and transit

Places stay things (address, lat, lon). They do not need a home tile; they show up as a "leave by" line on events, and as a picker in the sheet.

- **MTD v3 API**: base `https://api.mtd.dev` (no version prefix), key in the `X-ApiKey` header. The key is the production secret `MTD_API_KEY`; calls go through a Worker proxy (`/api/v2/transit/*`) so the key never reaches the browser or a module.
- v3 endpoints that matter: `GET /stops` (all stops with coordinates, cache daily), `GET /stops/search?query=`, `GET /stops/{stopId}/departures` (realtime, optional `routes`, `time`), `GET /stops/{stopId}/schedule`, `GET /stops/{stopId}/route-groups`.
- v3 has **no trip planner and no nearby-stops endpoint** (checked against its OpenAPI file). So leave-by is computed by us: nearest stops to origin and destination from the cached stop list, route groups that serve both, next departure from the origin stop, plus walking time at each end. Walk-only is the fallback and is often the answer on campus. The older v2.2 API has a planned-trips call if this proves too crude.
- Origin is browser geolocation (`navigator.geolocation`, asked once), falling back to the place of the previous event, then Home.
- Leave by = event start, minus travel, minus a 5 minute buffer. Recomputed when the home screen opens and 30 minutes before.

## Add and edit

- **Add**: one input, natural language (`lab report fri 5pm`). Under it one choice: When, Before, During, After. The last three show a short list of upcoming events. Enter saves. Category is guessed from words and from the event it is attached to.
- **Sheet** (Details, or Open on any row), five fields and nothing else: Title; When (date, optional time, with one line saying whether it is a task, an event or a deadline); Attach to (None, Before, During, After plus an event); Category (six chips); Notes.
- Dropped from the sheet: form, status, tags editor, link types, prep lead, offsets, location. Location comes from the attached event or from the text. Repeats are typed (`every tue thu 7am`).
