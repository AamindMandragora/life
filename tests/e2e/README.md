# Browser tests

Click-through tests with Playwright against a local `wrangler dev`. Dates are pinned to December 2026.

```sh
rm -rf .wrangler/state/v3/d1 && npm run db:local    # fresh local database
npm run dev                                          # in another terminal
export LIFE_TOKEN=<APP_TOKEN from .dev.vars>
node tests/e2e/seed.mjs
node tests/e2e/flow.mjs && node tests/e2e/phone.mjs && node tests/e2e/touch.mjs
```

Screenshots go to `tests/e2e/shots/<test>/` (ignored by git, replaced on every run). First time: `npx playwright install chromium`.
