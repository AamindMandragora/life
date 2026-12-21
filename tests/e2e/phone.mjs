// iPhone-sized screenshots of every main screen; fails if any page scrolls sideways.
import { chromium, devices } from 'playwright';
import { mkdirSync, rmSync } from 'fs';
const SP = (process.env.OUT || 'tests/e2e/shots') + '/phone'; const TOK = process.env.LIFE_TOKEN; const BASE = process.env.BASE || 'http://localhost:8787';
rmSync(SP, { recursive: true, force: true }); mkdirSync(SP, { recursive: true }); // fresh screenshots every run
const b = await chromium.launch();
const ctx = await b.newContext({ ...devices['iPhone 13'], timezoneId: 'America/Chicago' });
const p = await ctx.newPage();
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto(BASE + '/#/?token=' + TOK); await p.waitForTimeout(800);
const shots = [['home', '#/'], ['db', '#/db'], ['tag', '#/t/school'], ['month', '#/cal/month/2026-12-19'], ['together', '#/together'], ['goals', '#/goals'], ['settings', '#/settings']];
const over = {};
for (const [n, h] of shots) {
  await p.goto(BASE + '/' + h); await p.waitForTimeout(700);
  over[n] = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await p.screenshot({ path: SP + '/m_' + n + '.png' });
}
await p.goto(BASE + '/#/db'); await p.waitForTimeout(600); await p.tap('[data-vact=filters]'); await p.waitForTimeout(300); await p.screenshot({ path: SP + '/m_dbopen.png' });
await p.goto(BASE + '/#/'); await p.waitForTimeout(500);
await p.tap('.mbar [data-act=new]').catch((e) => errs.push('tap new: ' + e.message.split('\n')[0]));
await p.waitForTimeout(500);
await p.screenshot({ path: SP + '/m_sheet.png' });
await p.keyboard.press('Escape');
await p.tap('.mbar [data-act=menu]').catch((e) => errs.push('tap menu: ' + e.message.split('\n')[0]));
await p.waitForTimeout(400);
await p.screenshot({ path: SP + '/m_menu.png' });
console.log(JSON.stringify({ errs, over }));
if (errs.length || Object.values(over).some((v) => v > 0)) process.exitCode = 1;
await b.close();