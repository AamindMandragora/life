# Life v2: design

One owner today, multi-user-ready. Same stack: a Cloudflare Worker, D1, and a vanilla JS PWA.

## Primitives

Every row in `entries` is one of four types:

| type    | what it is                                  | `date` means            | examples |
|---------|---------------------------------------------|-------------------------|----------|
| `thing` | a concept that exists on its own            | optional "next" date    | recipe, person, friend, course, project, place, pantry item, startup, goal, gym plan |
| `task`  | to do, not time-bound (may have a due date) | due (date or datetime)  | homework, "GPU backend", buy chicken, apply to X |
| `event` | to do at a time                             | start (floating local)  | class meeting, gym session, interview, chat, work session |
| `log`   | a record that something happened            | when it happened        | food eaten (calories), weigh-in, lift sets |

`log` is the one addition to the three families. Records are not things, and they are not to-dos. Without them, calorie tracking would have to pretend each meal was a done event.

**Forms** are named field presets on top of a type (`form` column). They replace the 16 hard-coded kinds, and they are configuration: `public/model.js` FORMS, extendable via the `forms` setting. A form sets the label, default tags, a status pipeline, which statuses count as done, the date label, fields, and the reminder lead. An entry without a form is a plain task, event, thing or log.

```
entries(id, user_id, type, form, title, status, date, minutes, rrule, notes, data JSON, created_at, updated_at)
entry_tags(entry_id, user_id, tag)            -- tag = path, e.g. 'school/CS 374'
tags(user_id, path, config JSON)              -- color, icon, tile, order, widgets
links(id, user_id, from_id, to_id, type, offset_min, data JSON, created_at)
settings(user_id, key, value)
users(id, name, email, created_at) · identities(provider, subject, user_id, login) · tokens(hash, user_id, scope, label)
```

Every entry has a `notes` column (not buried in data), and every sheet shows it.

## Classifications (tags)

- A tag is a slash path. `school/CS 374` implies `school`: a filter on `school` matches children.
- An entry can have any number of tags.
- A tag row is optional metadata: `{label, color, icon, tile, order, widgets}`.
- Areas are top-level tags with `tile: true`. The home tiles, the category chips on the day list and the colors all come from these rows.
- Default areas: gym, food, jobs, school, projects (now separate from school), social, goals, places.
- `widgets` picks built-in panels for an area (gym today/plan, calories, pantry/cart, pipeline, friends...).
- A tag with no widgets gets the generic view: today and upcoming events, open tasks, things grouped by form, recently done. A new area is therefore just a tag with `tile: true`, no code. Nested tags (`#/t/school/CS 374`) use the same generic view.

## Relations (links)

`links(from → to, type, offset_min)`, generic, any entry to any entry:

| type         | reads as                          | used for |
|--------------|-----------------------------------|----------|
| `before`     | from must happen before to        | prep tasks ("before you go"), event chains |
| `during`     | from happens during to            | things to bring up in a chat or interview |
| `after`      | from follows to                   | thank-you notes, follow-ups |
| `part-of`    | from belongs to to                | assignment → course, class meeting → course, task → project |
| `about`      | from concerns to                  | food log → recipe, chat → person, gym session → plan |
| `session-of` | from (an event) is time for to    | work sessions for a task or project |

`to_occ` (optional, `YYYY-MM-DD`) points a link at one occurrence of a recurring target, for example a task to finish before today's class; null is the whole series. Prep reminders, the before task's due time and the hanging tabs on the timeline follow that occurrence, including when it is moved.

In the app you link by hand from one picker (edit sheet "Links", or "Link" on an entry page): pick Before, During, After, Part of or Related, then search or type a new task. Direction is inferred: the task is the from side, events and then things are what it hangs on. On the home timeline each event card shows its linked tasks as small tabs: before tasks above the card, during tasks inside, after tasks below. Tap toggles done, press and hold opens.

People are things. Reaching out is a task ("DM Ada Lovelace", linked about the person), optionally with a time block (a session event linked session-of the task, "Schedule it"). Tasks and events convert into each other ("Make it an event" / "Make it a task"). Only events sit on the timeline. A repeating task's occurrence can be stood in for by a specific task linked part-of the series at that occurrence ("Send one LinkedIn DM" on the 18th = "DM Alan Turing").

`offset_min` is optional: when the from-entry is due relative to the to-entry (for example -1440 = a day before). When it is null, `before` tasks use the target's `prep_lead` (night before, morning of, N minutes). Moving an event re-dates its open `before` tasks. Sheets show both directions ("Before this", "Part of", "Sessions"...). The old `data.before` and `data.sessions` are gone.

## Recurrence

- Events carry an RFC 5545 `rrule` (FREQ=DAILY|WEEKLY|MONTHLY|YEARLY, INTERVAL, BYDAY, UNTIL, COUNT). `date` is DTSTART as floating local time.
- Occurrences are keyed `id@YYYY-MM-DD`.
- Per-occurrence changes live in `data.occ[YYYY-MM-DD]`: `{skip}`, or `{start, minutes, location, done, notes}`.
- One shared expander (`public/model.js`) serves the day list, the week bar, reminders, MCP and the ICS feed.
- In the feed, skipped and moved occurrences become EXDATEs, and each moved one is also emitted as its own VEVENT. Times stay floating.
- The gym schedule (`settings.gym`) becomes recurring `form: gym` events, so skip, move and drag work like any event. Class meetings become recurring `form: class` events linked `part-of` the course.
- A recurring event can set `data.ext_title` to hide its duplicate from an imported Google calendar.

## Calorie tracker

- Each food is a `log` with `form: food`: `{title, date, data: {kcal, protein, servings}}`, linked `about` → recipe when it came from one.
- The daily target comes from the profile: Mifflin-St Jeor × 1.45, minus pace × 500 kcal, with a floor. `profile.kcal_target` and `profile.protein_target` override it.
- Food → Today shows eaten vs target and protein, remaining kcal, a 7-day bar strip with the target line, and the pace implied by the 7-day average.
- Logging takes one tap from recent foods or recipes, or a typed line like `chicken bowl 600 45p`. The dock also understands `600 kcal ...` and `ate ...`.

## API, SDK, DSL

- REST under `/api/v2` (documented in `API.md`, also served at `/api.md`): entries CRUD and query (type, form, tag, status, from, to, q, open), links, tags (including rename), `day/:ymd` (expanded agenda), `calories/:ymd`, `quick` (the DSL), forms, settings, tokens, export.
- `public/sdk.js` is a dependency-free ES module for the browser or Node: `new Life({url, token}).add(...)`.
- The DSL is the quick-add language, shared by the app, `POST /api/v2/quick`, the CLI and MCP: `HW 11 CS 374 due dec 1 9pm #school`, `buy chicken`, `interview with Modular fri 2pm - bring resume`.
- Legacy `/api/items`, `/api/bulk` and `/api/settings` keep working through a kind↔form shim, so v1 scripts and the old CLI survive a cut-over. `/api/pushcal/*` is unchanged.

## Auth

- The env tokens keep their v1 meaning and map to the owner user: `APP_TOKEN` (bearer), `MCP_TOKEN` (URL path), `FEED_TOKEN` (URL path) and `PUSH_TOKEN` (Apps Script).
- Every table has `user_id`, and every query is scoped by it.
- Per-user API, feed and MCP tokens live hashed in `tokens`.
- OAuth sign-in with GitHub (Google uses the same code path) via `/auth/<provider>`. It is enabled when `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` are set.
- The owner is bound by `OWNER_GITHUB`. Other logins are refused unless `SIGNUP=open`, in which case each gets an empty account.
- A session is an HMAC-signed cookie. Requests with cookie auth that change data must send `x-life: 1`, which blocks CSRF.

## Migration (v1 kind → v2)

| v1 kind    | v2 type/form          | tags                       | notes |
|------------|-----------------------|----------------------------|-------|
| task       | task                  | from `data.area` (life → none) | `before` → link before, `sessions[]` → session events + session-of. An area-school task naming a project → tag projects + part-of |
| event      | event                 | none                       | minutes → column, external kept |
| app        | task/application      | jobs                       | pipeline statuses kept |
| jobevent   | event/interview       | jobs                       | sessions → session events |
| startup    | thing/startup         | jobs                       | pipeline + follow-up date kept |
| person     | thing/person          | jobs                       | pipeline + next-step date kept |
| friend     | thing/friend          | social                     | cadence and log kept |
| goal       | thing/goal            | goals                      | |
| class      | thing/course          | school, school/<code>      | meeting times imported from the School calendar as recurring class events |
| assignment | task/assignment       | school, school/<code>      | `data.class` → part-of course |
| project    | thing/project         | projects                   | "X: Y" sub-projects → task "Y" part-of X |
| pantry     | thing/pantry          | food                       | |
| shop       | task/shop             | food                       | |
| meal       | thing/meal (Recipe)   | food                       | |
| lift       | log/lift              | gym                        | |
| weigh      | log/weigh             | gym                        | |
| settings.gym    | event/gym ×2 (weekday, weekend) + thing/plan | gym | overrides → occ |
| settings.places | thing/place        | places                     | hours and travel in data |

`data.notes` moves to the `notes` column. IDs are preserved.

## What could be added later

- **Repeating tasks** ("again N days after done"). These would replace the friend cadence special case and the 30 copies of "Send one LinkedIn DM".
- **Templates**: an interview that auto-attaches "research company" and "prep questions".
- **Saved views**: a tag defined as a query.
- **Actual vs planned time** on sessions.
- **Blocked-by** between tasks. This is a `before` link between two tasks.
