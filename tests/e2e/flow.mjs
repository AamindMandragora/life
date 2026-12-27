// Desktop click-through: sheet, required fields, calendar drag create/move, month drag, done, views, board, item page.
import { chromium } from 'playwright';
import { mkdirSync, rmSync } from 'fs';
const SP = (process.env.OUT || 'tests/e2e/shots') + '/flow'; const TOK = process.env.LIFE_TOKEN; const BASE = process.env.BASE || 'http://localhost:8787';
rmSync(SP, { recursive: true, force: true }); mkdirSync(SP, { recursive: true }); // fresh screenshots every run

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 }, timezoneId: 'America/Chicago' });
const p = await ctx.newPage();
const log = [];
p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) log.push('console ' + m.text()); });
p.on('pageerror', (e) => log.push('PAGEERROR ' + e.message));
p.on('dialog', (d) => d.accept(d.type() === 'prompt' ? '' : undefined));
const step = async (name, fn) => { try { await fn(); log.push('ok ' + name); } catch (e) { log.push('FAIL ' + name + ': ' + e.message.split('\n')[0]); } };
await p.goto(BASE + '/#/?token=' + TOK);
await p.waitForTimeout(800);
await step('new task via sheet', async () => {
  await p.click('.side .newbtn');
  await p.fill('#f-title', 'Write essay');
  await p.click('[data-s=show][data-k=tags]');
  await p.fill('#f-tag', 'school/ENG 100');
  await p.keyboard.press('Enter');
  await p.click('[data-s=show][data-k=rels]');
  await p.selectOption('#f-reltype', { label: 'Before event' });
  await p.fill('#f-relq', 'Interview');
  await p.waitForTimeout(200);
  await p.click('#f-relres .relhit');
  await p.screenshot({ path: SP + '/f_sheet.png' });
  await p.click('#sheet button[type=submit]');
  await p.waitForTimeout(500);
  if (await p.locator('#sheet[open]').count()) throw new Error('sheet still open: ' + await p.textContent('#f-err'));
});
await step('required field error', async () => {
  await p.click('.side .newbtn');
  await p.click('[data-s=kind][data-k=info]');
  await p.fill('#f-title', 'No body');
  await p.click('#sheet button[type=submit]');
  const err = await p.textContent('#f-err');
  if (!/body/.test(err)) throw new Error('no error shown: ' + err);
  await p.fill('#f-body', 'Some **notes** here');
  await p.click('#sheet button[type=submit]');
  await p.waitForTimeout(400);
});
await step('week drag create', async () => {
  await p.goto(BASE + '/#/cal/week/2026-12-18');
  await p.waitForTimeout(600);
  const col = p.locator('.gcol[data-day="2026-12-16"]');
  const box = await col.boundingBox();
  await p.locator('.gscroll').evaluate((el) => (el.scrollTop = 48 * 8));
  const b2 = await col.boundingBox();
  const y = (await p.locator('.gscroll').boundingBox()).y;
  await p.mouse.move(b2.x + 20, y + 48 * 1 + 2);
  await p.mouse.down();
  await p.mouse.move(b2.x + 20, y + 48 * 2.5, { steps: 5 });
  await p.mouse.up();
  await p.waitForTimeout(300);
  const s = await p.inputValue('#f-s-t'), e = await p.inputValue('#f-e-t');
  await p.fill('#f-title', 'Study block');
  await p.click('#sheet button[type=submit]');
  await p.waitForTimeout(500);
  log.push('  created ' + s + '-' + e);
});
await step('drag event to move', async () => {
  const blk = p.locator('.blk', { hasText: 'Study block' });
  const bb = await blk.boundingBox();
  const target = await p.locator('.gcol[data-day="2026-12-17"]').boundingBox();
  await p.mouse.move(bb.x + 10, bb.y + 8);
  await p.mouse.down();
  await p.mouse.move(target.x + 30, bb.y + 8 + 48, { steps: 8 });
  await p.mouse.up();
  await p.waitForTimeout(600);
  const r = await p.evaluate(async () => (await (await fetch('/api/items?q=Study', { headers: { authorization: 'Bearer ' + localStorage.getItem('life-token') } })).json()).map((x) => x.start + ' ' + x.end));
  log.push('  moved to ' + r);
  await p.screenshot({ path: SP + '/f_week.png' });
});
await step('month drag task', async () => {
  await p.goto(BASE + '/#/cal/month/2026-12-18');
  await p.waitForTimeout(500);
  await p.dragAndDrop('.cc.task:has-text("Buy groceries")', '.mcell[data-day="2026-12-23"]');
  await p.waitForTimeout(500);
  const r = await p.evaluate(async () => (await (await fetch('/api/items?q=groceries', { headers: { authorization: 'Bearer ' + localStorage.getItem('life-token') } })).json()).map((x) => x.due));
  log.push('  groceries due ' + r);
});
await step('done toggle', async () => {
  await p.click('.cc.task:has-text("Final exam") .cb');
  await p.waitForTimeout(400);
});
for (const r of ['/tasks', '/db', '/t/jobs', '/t/school', '/widgets/new']) {
  await step('visit ' + r, async () => { await p.goto(BASE + '/#' + r); await p.waitForTimeout(r.includes('widgets') ? 1500 : 500); await p.screenshot({ path: SP + '/f' + r.replace(/\W+/g, '_') + '.png' }); });
}
await step('board', async () => {
  await p.goto(BASE + '/#/db');
  await p.waitForTimeout(400);
  await p.click('[data-vact=layout][data-l=board]');
  await p.selectOption('[data-vset=group]', 'field:status');
  await p.waitForTimeout(300);
  await p.screenshot({ path: SP + '/f_board.png' });
});
await step('item page', async () => {
  const id = await p.evaluate(async () => (await (await fetch('/api/items?q=Legs', { headers: { authorization: 'Bearer ' + localStorage.getItem('life-token') } })).json())[0].id);
  await p.goto(BASE + '/#/i/' + id);
  await p.waitForTimeout(400);
  await p.screenshot({ path: SP + '/f_item.png' });
});
await step('goals: add habit and reward, task points', async () => {
  await p.goto(BASE + '/#/goals');
  await p.waitForTimeout(600);
  await p.click('.sec-h:has(h2:text-is("Habits")) details.add summary');
  const f = p.locator('form[data-form=habit]').first();
  await f.locator('[name=name]').fill('Gym test');
  await f.locator('[name=target]').fill('3');
  await f.locator('[name=tag]').selectOption('school');
  await f.locator('button').click();
  await p.waitForSelector('.hcard:has-text("Gym test")');
  await p.click('.sec-h:has(h2:text-is("Rewards")) details.add summary');
  const g = p.locator('form[data-form=reward]').first();
  await g.locator('[name=name]').fill('Boba test');
  await g.locator('[name=cost]').fill('5');
  await g.locator('button').click();
  await p.waitForSelector('.rcard:has-text("Boba test")');
  await p.click('.sec-h:has(h2:text-is("Big goals")) details.add summary');
  const q = p.locator('form[data-form=goal]').first();
  await q.locator('[name=name]').fill('Pass school');
  await q.locator('[name=tags]').fill('school');
  await q.locator('[name=levels]').fill('Surviving, Coasting, Acing');
  await q.locator('button').click();
  await p.waitForSelector('.gcard:has-text("Pass school") .lname:has-text("Surviving")');
  if (!(await p.locator('.gcard:has-text("Pass school") .gc-habits:has-text("Gym test")').count())) throw new Error('habit under the goal tag not listed on the goal');
  // the task editor has a points stepper; set 3 and check it saved
  await p.goto(BASE + '/#/db');
  await p.waitForTimeout(400);
  const hw = await p.evaluate(async () => (await (await fetch('/api/items?q=HW 12', { headers: { authorization: 'Bearer ' + localStorage.getItem('life-token') } })).json())[0].id);
  await p.click('text=HW 12', { timeout: 5000 });
  await p.waitForSelector('#f-pts', { timeout: 5000 }).catch(async (e) => { await p.screenshot({ path: SP + '/f_goals_fail.png' }); throw e; });
  await p.click('[data-s=pts][data-d="1"]');
  await p.click('[data-s=pts][data-d="1"]');
  await p.click('#sheet button:has-text("Save")');
  await p.waitForTimeout(500);
  const pts = await p.evaluate(async () => (await (await fetch('/api/items?q=HW 12', { headers: { authorization: 'Bearer ' + localStorage.getItem('life-token') } })).json())[0].fields.points);
  log.push('  HW 12 points ' + pts);
  if (pts !== 3) throw new Error('points not saved');
  await p.goto(BASE + '/#/goals'); await p.waitForTimeout(500);
  await p.screenshot({ path: SP + '/f_goals.png', fullPage: true });
});
await step('edit settings things in place', async () => {
  const get = (k) => p.evaluate(async (k) => (await (await fetch('/api/settings', { headers: { authorization: 'Bearer ' + localStorage.getItem('life-token') } })).json())[k], k);
  await p.goto(BASE + '/#/settings'); await p.waitForTimeout(600);
  // a linked calendar: rename it and change its link
  await p.fill('[data-form=cal-add] [name=name]', 'Cal A'); await p.fill('[data-form=cal-add] [name=url]', 'https://example.com/a.ics');
  await p.click('[data-form=cal-add] button'); await p.waitForTimeout(800);
  await p.click('#cals .trow:has-text("Cal A") summary');
  await p.fill('[data-form=cal-edit] [name=name]', 'Cal B'); await p.fill('[data-form=cal-edit] [name=url]', 'https://example.com/b.ics');
  await p.click('[data-form=cal-edit] button.primary'); await p.waitForTimeout(800);
  const cals = await get('calendars');
  if (cals?.[0]?.name !== 'Cal B' || !cals[0].url.endsWith('b.ics')) throw new Error('calendar not edited: ' + JSON.stringify(cals));
  // a special day: change its name, date and kind
  await p.fill('[data-form=sp-add] [name=title]', 'Mom bday'); await p.fill('[data-form=sp-add] [name=date]', '1970-03-04');
  await p.click('[data-form=sp-add] button'); await p.waitForTimeout(600);
  await p.click('#special .trow:has-text("Mom bday") summary');
  await p.fill('[data-form=sp-edit] [name=title]', 'Mom birthday'); await p.fill('[data-form=sp-edit] [name=date]', '1970-03-05');
  await p.check('[data-form=sp-edit] [name=noyear]');
  await p.click('[data-form=sp-edit] button.primary'); await p.waitForTimeout(600);
  const sp = await get('special_days');
  if (sp?.length !== 1 || sp[0].title !== 'Mom birthday' || sp[0].date !== '0000-03-05') throw new Error('special day not edited: ' + JSON.stringify(sp));
  // a token: rename it
  await p.click('[data-act=token][data-scope=feed]'); await p.waitForTimeout(500);
  await p.goto(BASE + '/#/'); await p.waitForTimeout(200); await p.goto(BASE + '/#/settings'); await p.waitForTimeout(700);
  const ti = p.locator('input[data-token]').last();
  await ti.fill('Phone calendar'); await ti.press('Tab'); await p.waitForTimeout(500);
  const toks = await p.evaluate(async () => (await (await fetch('/api/tokens', { headers: { authorization: 'Bearer ' + localStorage.getItem('life-token') } })).json()).map((t) => t.label));
  if (!toks.includes('Phone calendar')) throw new Error('token not renamed: ' + toks);
  await p.click('#cals .trow:has-text("Cal B") summary');
  await p.screenshot({ path: SP + '/f_settings_edit.png', fullPage: true });
});
await step('plan time for a task', async () => {
  const q = (path) => p.evaluate(async (path) => (await (await fetch('/api/' + path, { headers: { authorization: 'Bearer ' + localStorage.getItem('life-token') } })).json()), path);
  await p.goto(BASE + '/#/db'); await p.waitForTimeout(500);
  await p.click('text=Buy groceries', { timeout: 5000 });
  await p.click('#sheet [data-s=plan]');
  await p.waitForTimeout(1200);
  const t = (await q('items?kind=task&q=Buy groceries'))[0];
  const full = await q('items/' + t.id);
  const block = full.rels.find((r) => r.type === 'during');
  if (!block) throw new Error('no work block linked');
  const ev = await q('items/' + block.other.id);
  log.push('  block ' + ev.start + '–' + ev.end + ', task due ' + full.due + ', deadline ' + full.fields.deadline);
  if (full.due !== ev.end) throw new Error('task not due at the end of its block');
  if (!full.fields.deadline) throw new Error('deadline not kept');
  await p.goto(BASE + '/#/i/' + t.id); await p.waitForTimeout(500);
  await p.click('[data-act=edit]', { timeout: 5000 });
  await p.waitForSelector('#sheet #f-due-d[disabled]', { timeout: 5000 });
  await p.screenshot({ path: SP + '/f_plan.png' });
  await p.keyboard.press('Escape');
});
await step('plan a 2h block, and drag a task onto the week', async () => {
  const q = (path) => p.evaluate(async (path) => (await (await fetch('/api/' + path, { headers: { authorization: 'Bearer ' + localStorage.getItem('life-token') } })).json()), path);
  const mins = (a, b) => (Date.parse(b + ':00Z') - Date.parse(a + ':00Z')) / 60000;
  // length picker
  const hw = (await q('items?kind=task&q=HW 12'))[0];
  await p.goto(BASE + '/#/i/' + hw.id); await p.waitForTimeout(400);
  await p.click('[data-act=edit]');
  await p.selectOption('#f-plan-len', '120');
  await p.click('#sheet [data-s=plan]');
  await p.waitForTimeout(1200);
  const hwf = await q('items/' + hw.id);
  const b1 = await q('items/' + hwf.rels.find((r) => r.type === 'during').other.id);
  log.push('  2h block ' + b1.start + '–' + b1.end + ', minutes ' + hwf.fields.minutes);
  if (mins(b1.start, b1.end) !== 120 || hwf.fields.minutes !== 120 || hwf.due !== b1.end) throw new Error('2h block not right');
  // drag an all-day task from the week's all-day row into 3pm
  const t0 = await p.evaluate(() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); });
  await p.goto(BASE + '/#/cal/week/' + t0); await p.waitForTimeout(700);
  const ok = await p.evaluate(() => {
    const chip = [...document.querySelectorAll('.gall .cc')].find((c) => c.textContent.includes('Write essay'));
    const col = document.querySelector('.gcol.today');
    if (!chip || !col) return 'missing ' + !!chip + ' ' + !!col;
    const dt = new DataTransfer();
    chip.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    const r = col.getBoundingClientRect(), hour = parseFloat(getComputedStyle(document.querySelector('.grid')).getPropertyValue('--hour'));
    const y = r.top + hour * 15 + 2;
    col.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 10, clientY: y }));
    col.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 10, clientY: y }));
    return 'ok';
  });
  if (ok !== 'ok') throw new Error(ok);
  await p.waitForTimeout(1200);
  const we = (await q('items?kind=task&q=Write essay'))[0];
  const wf = await q('items/' + we.id);
  const b2l = wf.rels.find((r) => r.type === 'during');
  if (!b2l) throw new Error('drop made no block');
  const b2 = await q('items/' + b2l.other.id);
  log.push('  dropped block ' + b2.start + '–' + b2.end + ', task due ' + wf.due);
  if (b2.start.slice(11) !== '15:00' || wf.due !== b2.end) throw new Error('drop block not at 3pm');
  if (await p.locator('.gall .cc:has-text("Write essay")').count()) throw new Error('planned task still shown on its own');
  await p.screenshot({ path: SP + '/f_plan_week.png' });
});
await step('delete on a phone, through the in-app confirm', async () => {
  const q = (path, opt) => p.evaluate(async ([path, opt]) => (await (await fetch('/api/' + path, { ...opt, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + localStorage.getItem('life-token') } })).json()), [path, opt]);
  await p.setViewportSize({ width: 390, height: 844 });
  const made = await q('items', { method: 'POST', body: JSON.stringify({ kind: 'task', title: 'Throwaway', due: '2027-01-05' }) });
  const id = (made.items || [made])[0].id;
  await p.goto(BASE + '/#/i/' + id); await p.reload(); await p.waitForTimeout(800);
  await p.click('[data-act=edit]', { timeout: 5000 });
  await p.click('#sheet [data-s=delete]', { timeout: 5000 });
  await p.waitForSelector('dialog#ask[open]', { timeout: 3000 });
  await p.screenshot({ path: SP + '/f_ask.png' });
  await p.click('#ask [value=yes]');
  await p.waitForTimeout(800);
  const left = await q('items?kind=task&q=Throwaway');
  if (left.length) throw new Error('not deleted');
  await p.setViewportSize({ width: 1400, height: 900 });
});
await step('undo a skip from the editor', async () => {
  const q = (path, opt) => p.evaluate(async ([path, opt]) => (await (await fetch('/api/' + path, { ...opt, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + localStorage.getItem('life-token') } })).json()), [path, opt]);
  const made = await q('items', { method: 'POST', body: JSON.stringify({ kind: 'task', title: 'Daily ping', due: '2027-01-01T20:00', rrule: 'FREQ=DAILY', occ: { '2027-01-03': { skip: true } } }) });
  const id = (made.items || [made])[0].id;
  await p.goto(BASE + '/#/i/' + id); await p.reload(); await p.waitForTimeout(800);
  await p.click('[data-act=edit]', { timeout: 5000 });
  await p.click('#sheet [data-s=unskip][data-k="2027-01-03"]', { timeout: 5000 });
  await p.waitForTimeout(700);
  const after = await q('items/' + id);
  if (after.occ?.['2027-01-03']?.skip) throw new Error('still skipped');
  if (await p.locator('#sheet [data-s=unskip]').count()) throw new Error('chip still shown');
});
await b.close();
console.log(log.join('\n'));
if (log.some((l) => l.startsWith('FAIL') || l.startsWith('PAGEERROR'))) process.exitCode = 1;
