# Life v3: design

A Cloudflare Worker, one D1 database and a vanilla JS app with no build step. Every row is scoped by `user_id`, so several people can use one deployment.

## Phase 1 (this): bare bones

- **Three primitives** in one `items` table: task (title, due), event (title, start, end), info (title, body). Nothing else is required; anything else is optional: body, tags, fields, repeat, relations.
- **Relations** (`rels`): before / during / after (task → event), requires (task → task), with / for (anything → info). Optionally to one occurrence of a repeating item.
- **Tags** are slash paths. The top segment is a page (sidebar); deeper segments are sections on that page. A tag can declare typed fields, which items under it get in the editor.
- **Views**: Today, Calendar (month / week / day, drag to create, move, and resize), Tasks, All items (table / list / board with filter, group and sort), saved views.
- **API for everything** (`API.md`): REST, SDK (`public/sdk.js`), CLI (`bin/life`), MCP (`src/mcp.js`), ICS feed, and sandboxed **widgets** with a `life.*` bridge.

Files: `public/core.js` (pure model: dates, recurrence, filters, shared by Worker and app), `src/store.js` (D1 access and validation), `src/api.js`, `src/mcp.js`, `src/feed.js`, `src/reminders.js`; app: `public/app.js` (shell and routes), `ui.js` (state and helpers), `sheet.js` (the editor), `cal.js`, `views.js`, `pages.js`, `widgets.js`.

The v2 tables (`entries`, `entry_tags`, `tags`, `links`) stay in D1 untouched; v3 starts empty.

## Phase 2 (next): gamify

Streaks, quotas, rewards with your own criteria, skill trees, and a head-to-head between accounts. `done_at` on tasks and per occurrence (`occ[day].done_at`) is the raw material.

## Phase 3: restyle

`public/style.css` is deliberately plain.
