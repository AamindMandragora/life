# Life v3: design

A Cloudflare Worker, one D1 database and a vanilla JS app with no build step. Every row is scoped by `user_id`, so several people can use one deployment.

## Model

- **Three primitives** in one `items` table: task (title, due), event (title, start, end), info (title, body). Everything else is optional: body, tags, fields, repeat, relations.
- **Relations** (`rels`): before / during / after (task → event), requires (task → task), with / for (anything → info), optionally to one occurrence of a repeating item.
- **Tags** are slash paths. The top segment is a page in the sidebar; deeper segments are sections on it. A tag can declare typed fields.
- **API for everything** (`API.md`): REST, SDK (`public/sdk.js`), CLI (`bin/life`), MCP (`src/mcp.js`), ICS feed, and sandboxed widgets with a `life.*` bridge.

## Points (`src/game.js`)

An append-only `ledger`, scored from the server clock so it can't be backdated. Tasks are worth 1 point by default (up to 10). Finishing early pays more and late pays half. Work done within an hour of being added earns nothing. Habits (n per day or week, matched by tag or word) build streaks, and a missed period costs its stake. You set the rewards, by points and/or a streak. Friends can dispute a completion within 3 days.

## Look (`public/style.css`)

"Ink": white paper, black type, hairline rules, square corners, one violet accent and a pale violet highlight for things you earned. Instrument Serif for page titles and big numbers, Inter for everything else. Each page has its own layout: Today has a masthead and timeline, Goals a scoreboard rail, Together a head-to-head split, tag pages a band in the tag's color.

## iPhone

Two routes, both set up from Settings → iPhone. **Scriptable** (`public/ios/life-widget.js`): a one-tap download with your server and key built in. **The Life app** (`ios/`): a SwiftUI wrapper around the web app plus a WidgetKit widget. GitHub Actions (`.github/workflows/ios.yml`) builds an unsigned IPA and an AltStore/SideStore source into the `ios-latest` release, and SideStore/AltStore sign it on the phone. "Connect the app" opens `lifeapp://connect` to hand the app a key.

## Files

`public/core.js` (pure model shared by Worker and app), `src/store.js` (D1 and validation), `src/api.js`, `src/game.js`, `src/social.js`, `src/auth.js`, `src/mcp.js`, `src/feed.js`, `src/reminders.js`. App: `public/app.js` (shell and routes), `ui.js` (state and helpers), `sheet.js` (editor), `cal.js`, `views.js`, `pages.js`, `goals.js`, `together.js`, `widgets.js`. Tests: `tests/e2e`.
