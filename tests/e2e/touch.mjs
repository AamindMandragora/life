// Touch taps on the calendar: empty slot -> new event, event -> opens it, month day -> day view.
import { chromium, devices } from 'playwright';
import { mkdirSync, rmSync } from 'fs';
const SP = (process.env.OUT || 'tests/e2e/shots') + '/touch'; const TOK = process.env.LIFE_TOKEN; const BASE = process.env.BASE || 'http://localhost:8787';
rmSync(SP, { recursive: true, force: true }); mkdirSync(SP, { recursive: true }); // fresh screenshots every run
const b = await chromium.launch();
const p = await (await b.newContext({ ...devices['iPhone 13'], timezoneId: 'America/Chicago' })).newPage();
const log = []; p.on('pageerror', (e) => log.push('ERR ' + e.message));
await p.goto(BASE + '/#/?token=' + TOK); await p.waitForTimeout(700);
for (const v of ['day', 'week']) {
  await p.goto(BASE + '/#/cal/' + v + '/2026-12-19'); await p.waitForTimeout(700);
  const col = await p.locator('.gcol[data-day="2026-12-19"]').boundingBox();
  const g = await p.locator('.gscroll').boundingBox();
  // tap an empty slot near the bottom of the visible grid
  await p.touchscreen.tap(col.x + col.width / 2, g.y + g.height - 60); await p.waitForTimeout(500);
  log.push(v + ' tap empty -> sheet open: ' + (await p.locator('#sheet[open]').count()) + ' start=' + (await p.inputValue('#f-start-t').catch(() => '?')) + ' kind=' + (await p.getAttribute('[data-s=kind].on', 'data-k').catch(() => '?')));
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  const blk = p.locator('.blk', { hasText: 'Gym' }).first();
  await blk.scrollIntoViewIfNeeded(); const bb = await blk.boundingBox();
  await p.touchscreen.tap(bb.x + bb.width / 2, bb.y + 10); await p.waitForTimeout(500);
  log.push(v + ' tap event -> sheet title: ' + (await p.inputValue('#f-title').catch(() => 'none')));
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
}
await p.goto(BASE + '/#/cal/month/2026-12-19'); await p.waitForTimeout(600);
await p.touchscreen.tap(...(await (async () => { const c = await p.locator('.mcell[data-day="2026-12-24"]').boundingBox(); return [c.x + c.width / 2, c.y + c.height - 10]; })())); await p.waitForTimeout(500);
log.push('month tap day -> ' + (await p.locator('#sheet[open]').count() ? 'sheet' : 'url ' + p.url().split('#')[1]));
console.log(log.join('\n'));
await b.close();