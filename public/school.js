// Settings → School: Canvas by its calendar link, Gradescope and PrairieLearn through the Life school script.
import { S, esc, api, toast, saveSetting } from '/ui.js';

const NAMES = { canvas: 'Canvas', gradescope: 'Gradescope', prairielearn: 'PrairieLearn' };
const ago = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return isNaN(m) ? '' : m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 2880 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago'; };
const status = (k) => { const s = S.settings['sync:' + k]; return s ? `<span class="muted small">synced ${ago(s.at)} · ${s.seen} seen${s.added ? ', ' + s.added + ' new' : ''}</span>` : '<span class="muted small">not synced yet</span>'; };

export function schoolPanel() {
  const ics = S.settings.canvas_ics || '';
  return `<section class="panel" id="school"><h2>School</h2>
    <p class="muted small">Assignments become tasks on a page per course (school/CS 374 and so on), and they update when a due date moves. Handed-in work gets checked off.</p>
    <h3 class="sub">Canvas</h3>
    <form class="calform" data-form="canvas">
      <input name="url" value="${esc(ics)}" placeholder="Canvas calendar link (Calendar → Calendar Feed)" aria-label="Canvas calendar link" autocomplete="off" autocapitalize="off" spellcheck="false">
      <button class="btn sm primary">${ics ? 'Save and sync' : 'Connect'}</button>
    </form>
    <div class="trow"><span class="grow">${status('canvas')}</span>${ics || S.settings['sync:canvas'] ? '<button class="btn sm ghost" data-act="school-canvas">Sync now</button>' : ''}</div>
    <h3 class="sub">Gradescope and PrairieLearn</h3>
    <p class="muted small">Neither has a feed, and both sit behind your school sign-in, so a small script does it from your browser while you're signed in. Open either site's home page and it sends every course's due dates, at most every 20 minutes.</p>
    <ol class="steps small">
      <li>Install <a href="https://www.tampermonkey.net/" target="_blank" rel="noopener">Tampermonkey</a> (Chrome, Firefox, Edge) or <a href="https://apps.apple.com/app/userscripts/id1463298887" target="_blank" rel="noopener">Userscripts</a> (Safari, iPhone).</li>
      <li><button class="link" data-act="school-script">Install the Life school script</button>. Your key is built in.</li>
      <li>Open Gradescope or PrairieLearn. A little "Life: …" note says what it sent.</li>
    </ol>
    <div class="trow"><span class="grow">Gradescope ${status('gradescope')}</span></div>
    <div class="trow"><span class="grow">PrairieLearn ${status('prairielearn')}</span></div>
  </section>`;
}

export async function schoolAction(a) {
  if (a === 'school-canvas') {
    const r = await api('sync/canvas', { method: 'POST', body: {} });
    S.settings['sync:canvas'] = r;
    toast(`Canvas: ${r.seen} assignments, ${r.added} new${r.changed ? ', ' + r.changed + ' updated' : ''}.`);
    window.dispatchEvent(new Event('life:reload'));
  } else if (a === 'school-script') {
    const w = window.open('', '_blank');
    const r = await api('tokens', { method: 'POST', body: { scope: 'api', label: 'School script' } });
    const url = `${location.origin}/school/${r.token}/life.user.js`;
    if (w) w.location = url; else location.href = url;
  }
}
export async function saveCanvas(form) {
  const url = String(new FormData(form).get('url') || '').trim();
  if (url && !/^(https|webcal):\/\//i.test(url)) return toast('That link should start with https://');
  if (!url) { await api('settings/canvas_ics', { method: 'DELETE' }); delete S.settings.canvas_ics; toast('Canvas disconnected.'); return window.dispatchEvent(new Event('life:changed')); }
  await saveSetting('canvas_ics', url);
  await schoolAction('school-canvas').catch((e) => toast("Saved, but couldn't sync yet: " + e.message));
}
