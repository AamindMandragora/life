// The body of the Life school script (the header with your server and key is added by /school/<key>/life.user.js).
// On Gradescope or PrairieLearn, while you're signed in, it reads your courses' assignments and due dates and sends them
// to Life, at most every 20 minutes (or right away on a course's own page). Nothing leaves your browser but that list.
(() => {
  if (typeof LIFE === 'undefined') return;
  const SRC = location.host.includes('gradescope') ? 'gradescope' : 'prairielearn';
  const NAME = SRC === 'gradescope' ? 'Gradescope' : 'PrairieLearn';
  const code = (s) => { const m = String(s || '').match(/(?:^|[^A-Za-z])([A-Za-z]{2,5})[ _-]?(\d{3})(?!\d)/); return m ? m[1].toUpperCase() + ' ' + m[2] : ''; };
  const text = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
  const page = async (path) => new DOMParser().parseFromString(await (await fetch(path, { credentials: 'include' })).text(), 'text/html');

  function badge(msg, bad) {
    const b = document.createElement('div');
    b.textContent = msg;
    b.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483647;font:500 12px/1.3 system-ui,sans-serif;padding:7px 11px;border-radius:2px;color:#fff;background:' + (bad ? '#b42318' : '#0b0b0f') + ';box-shadow:0 4px 14px rgba(0,0,0,.18);transition:opacity .4s';
    document.body.append(b);
    setTimeout(() => { b.style.opacity = '0'; setTimeout(() => b.remove(), 500); }, bad ? 9000 : 4500);
  }
  const send = (items) => new Promise((ok, no) => GM_xmlhttpRequest({
    method: 'POST', url: LIFE + '/api/sync/' + SRC, data: JSON.stringify({ items }),
    headers: { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' },
    onload: (r) => { let j = {}; try { j = JSON.parse(r.responseText); } catch {} r.status < 300 ? ok(j) : no(new Error(j.error || 'Life answered ' + r.status)); },
    onerror: () => no(new Error("couldn't reach Life")),
  }));

  // ---------- Gradescope: a course page lists its assignments ----------
  function gradescopeCourse(doc, courseId) {
    const course = code(text(doc.querySelector('.courseHeader--title')) || doc.title);
    const out = [];
    for (const r of doc.querySelectorAll('#assignments-student-table tbody tr')) {
      const head = r.querySelector('th') || r.cells[0];
      if (!head) continue;
      const a = head.querySelector('a[href*="/assignments/"]');
      const title = text(head.querySelector('a, button') || head);
      const id = a?.getAttribute('href').match(/assignments\/(\d+)/)?.[1] || head.querySelector('[data-assignment-id]')?.getAttribute('data-assignment-id') || courseId + ':' + title;
      const due = (r.querySelector('time.submissionTimeChart--dueDate') || r.querySelectorAll('time[datetime]')[1] || r.querySelector('time[datetime]'))?.getAttribute('datetime');
      const status = text(r.querySelector('.submissionStatus'));
      const done = !!status && !/no submission/i.test(status);
      if (title && due) out.push({ id, title, due, course, done, link: a ? new URL(a.getAttribute('href'), location.origin).href : location.origin + '/courses/' + courseId });
    }
    return out;
  }
  async function gradescope() {
    const here = location.pathname.match(/^\/courses\/(\d+)\/?$/);
    if (here) return gradescopeCourse(document, here[1]);
    const ids = [...new Set([...document.querySelectorAll('a[href^="/courses/"]')].map((a) => a.getAttribute('href').match(/^\/courses\/(\d+)\/?$/)?.[1]).filter(Boolean))].slice(0, 15);
    const lists = await Promise.all(ids.map(async (id) => gradescopeCourse(await page('/courses/' + id), id)));
    return lists.flat();
  }

  // ---------- PrairieLearn: a course instance's assessments page ----------
  const MON = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
  const p2 = (n) => String(n).padStart(2, '0');
  function plDue(s) {
    // "100% until 23:59, Sun, Sep 15" (sometimes with ", 2026" or "(CDT)")
    const m = s.match(/until\s+(\d{1,2}):(\d{2}),\s*[A-Za-z]{3},\s*([A-Z][a-z]{2})\s+(\d{1,2})(?:,\s*(\d{4}))?/);
    if (!m || !MON[m[3]]) return null;
    const now = new Date();
    let y = Number(m[5]) || now.getFullYear();
    if (!m[5]) { const d = new Date(y, MON[m[3]] - 1, Number(m[4])); if (d - now > 200 * 864e5) y--; else if (now - d > 165 * 864e5) y++; }
    return y + '-' + p2(MON[m[3]]) + '-' + p2(m[4]) + 'T' + p2(m[1]) + ':' + m[2];
  }
  function prairieCourse(doc) {
    const course = code(doc.title) || code(text(doc.querySelector('nav')));
    const out = [];
    for (const r of doc.querySelectorAll('table tbody tr')) {
      const a = r.querySelector('a[href*="/assessment/"]');
      if (!a) continue;
      const id = a.getAttribute('href').match(/assessment\/(\d+)/)?.[1];
      const label = text(r.querySelector('.badge'));
      const name = text(a);
      const due = plDue(text(r));
      const score = text(r.querySelector('.progress')) || (text(r).match(/(\d{1,3})%\s*$/)?.[0] || '');
      if (id && due) out.push({ id, title: label && !name.startsWith(label) ? label + ': ' + name : name, due, course, done: /\b100%/.test(score), link: new URL(a.getAttribute('href'), location.origin).href });
    }
    return out;
  }
  async function prairie() {
    if (/\/pl\/course_instance\/\d+\/assessments\/?$/.test(location.pathname)) return prairieCourse(document);
    const ids = [...new Set([...document.querySelectorAll('a[href*="/pl/course_instance/"]')].map((a) => a.getAttribute('href').match(/\/pl\/course_instance\/(\d+)/)?.[1]).filter(Boolean))].slice(0, 15);
    const lists = await Promise.all(ids.map(async (id) => prairieCourse(await page('/pl/course_instance/' + id + '/assessments'))));
    return lists.flat();
  }

  (async () => {
    const onCourse = /^\/courses\/\d+\/?$|\/assessments\/?$/.test(location.pathname);
    const last = Number(localStorage.getItem('life-sync-at') || 0);
    if (!onCourse && Date.now() - last < 20 * 60000) return;
    try {
      const items = SRC === 'gradescope' ? await gradescope() : await prairie();
      if (!items.length) { if (onCourse) badge('Life: no due dates found on this page'); return; }
      localStorage.setItem('life-sync-at', String(Date.now()));
      const r = await send(items);
      badge('Life: ' + items.length + ' from ' + NAME + (r.added ? ', ' + r.added + ' new' : '') + (r.changed ? ', ' + r.changed + ' updated' : '') + (r.checked ? ', ' + r.checked + ' checked off' : ''));
    } catch (e) { badge("Life couldn't sync " + NAME + ': ' + e.message, true); }
  })();
})();
