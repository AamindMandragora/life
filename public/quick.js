// The quick-add language ("DSL"), shared by the app's dock, POST /api/v2/quick, the CLI and MCP.
//   buy chicken                          -> task/shop #food
//   HW 11 374 due dec 1 9pm              -> task/assignment part-of CS 374
//   interview with Modular fri 2pm - bring resume, notes  -> event/interview + "before" tasks
//   CS 374 review every tue thu 7pm      -> recurring event (RRULE)
//   chicken bowl 600 kcal 45p            -> log/food
//   weigh 231.4                          -> log/weigh
//   add GPU backend to cherimoya #projects/cherimoya   -> task part-of cherimoya
// ctx: { now: 'YYYY-MM-DDTHH:MM' local, courses: [{id,title,tags}], projects: [{id,title}], people: [{id,title}], tags: [paths], form }
import { addDay, pad, normTag, dowOf, DOW, FORMS } from './model.js';

const WD = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const DAYRE = '(sun|mon|tues?|wed|thu|thur|thurs|fri|sat)(?:day|nesday|sday|urday|rsday)?';

export function parseQuick(raw, ctx = {}) {
  const now = ctx.now || new Date().toISOString().slice(0, 16);
  const today = now.slice(0, 10), nowT = now.slice(11, 16);
  let s = ` ${raw} `;
  let date = null, time = null, m, rrule = null, endTime = null;
  const cut = (x) => { s = s.replace(x, ' '); };

  // #tags
  const tags = [];
  s = s.replace(/\s#([\w./-]+)/g, (_, t) => { tags.push(resolveTag(t, ctx.tags || [])); return ' '; });

  // food / weight logs
  const kcalM = s.match(/\s(\d{2,4})\s*(?:kcal|cals?|calories)(?=\s)/i);
  const ateM = s.match(/^\s(?:ate|had|eat)\s/i);
  if (kcalM || ateM) {
    const data = {};
    if (kcalM) { data.kcal = Number(kcalM[1]); cut(kcalM[0]); }
    for (const [k, re] of [['protein', /\s(\d{1,3})\s*g?\s*(?:p|protein)(?=\s)/i], ['carbs', /\s(\d{1,3})\s*g?\s*(?:c|carbs?)(?=\s)/i], ['fat', /\s(\d{1,3})\s*g?\s*(?:f|fat)(?=\s)/i]]) {
      const mm = s.match(re);
      if (mm) { data[k] = Number(mm[1]); cut(mm[0]); }
    }
    if (ateM) s = s.replace(/^\s(?:ate|had|eat)\s/i, ' ');
    const t = s.replace(/\s+/g, ' ').trim();
    return { type: 'log', form: 'food', title: cap(t || 'Food'), date: now, status: null, tags: tags.length ? tags : ['food'], data, prep: [], parent: null, rrule: null, minutes: null };
  }
  if ((m = s.match(/^\s(?:weigh(?:ed)?|weight)\s+(\d{2,3}(?:\.\d)?)\s*(?:lbs?)?\s*$/i))) {
    return { type: 'log', form: 'weigh', title: `${Number(m[1])} lb`, date: today, status: null, tags: ['gym'], data: { lbs: Number(m[1]) }, prep: [], parent: null, rrule: null, minutes: null };
  }

  // time ranges "2-3pm", "10:30-11:45am"
  if ((m = s.match(/\s(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*[-–]\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)(?=\s)/i))) {
    const ap2 = m[6].toLowerCase(), ap1 = (m[3] || ap2).toLowerCase();
    const h1 = (Number(m[1]) % 12) + (ap1 === 'pm' ? 12 : 0), h2 = (Number(m[4]) % 12) + (ap2 === 'pm' ? 12 : 0);
    time = `${pad(h1)}:${pad(Number(m[2] || 0))}`; endTime = `${pad(h2)}:${pad(Number(m[5] || 0))}`; cut(m[0]);
  } else if ((m = s.match(/\s(?:at\s+|@\s*)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)(?=\s)/i))) {
    let h = Number(m[1]) % 12; if (/p/i.test(m[3])) h += 12;
    time = `${pad(h)}:${pad(Number(m[2] || 0))}`; cut(m[0]);
  } else if ((m = s.match(/\s(?:at\s+|@\s*)?([01]?\d|2[0-3]):([0-5]\d)(?=\s)/))) { time = `${pad(Number(m[1]))}:${m[2]}`; cut(m[0]); }
  else if ((m = s.match(/\s(?:at\s+)?noon(?=\s)/i))) { time = '12:00'; cut(m[0]); }
  else if ((m = s.match(/\s(?:at\s+)?midnight(?=\s)/i))) { time = '23:59'; cut(m[0]); }

  // repeat after done: "every 2 days after done", "again 3 days after done", "every other day after done"
  let repeatAfter = null;
  if ((m = s.match(/\s(?:again\s+|every\s+)?(\d+|other)\s+days?\s+after\s+(?:done|finishing|completion)(?=\s)/i))) { repeatAfter = m[1] === 'other' ? 2 : Number(m[1]); cut(m[0]); }
  else if ((m = s.match(/\s(?:every\s+other\s+day|every\s+(\d+)\s+days)(?=\s)/i))) { s = s.replace(m[0], ` @@every${m[1] || 2}@@ `); }
  // recurrence: "every day", "daily", "weekly", "every tue thu", "every other wed", "every 3 days"
  if ((m = s.match(/\s@@every(\d+)@@(?=\s)/))) { rrule = `FREQ=DAILY;INTERVAL=${m[1]}`; cut(m[0]); }
  else if ((m = s.match(new RegExp(`\\s(?:every|each)\\s+(other\\s+)?((?:${DAYRE}(?:\\s*(?:,|and|&)?\\s*)?)+)(?=\\s)`, 'i')))) {
    const days = [...m[2].matchAll(new RegExp(DAYRE, 'gi'))].map((x) => DOW[WD.indexOf(x[1].slice(0, 3).toLowerCase())]);
    rrule = `FREQ=WEEKLY;${m[1] ? 'INTERVAL=2;' : ''}BYDAY=${[...new Set(days)].join(',')}`;
    cut(m[0]);
    let n = 0;
    while (n < 7 && !days.includes(dowOf(addDay(today, n)))) n++;
    date = addDay(today, n);
  } else if (rrule) { /* every N days */ }
  else if ((m = s.match(/\s(?:every\s*day|daily)(?=\s)/i))) { rrule = 'FREQ=DAILY'; date = today; cut(m[0]); }
  else if ((m = s.match(/\s(?:every\s+week|weekly)(?=\s)/i))) { rrule = 'FREQ=WEEKLY'; cut(m[0]); }
  else if ((m = s.match(/\s(?:every\s+month|monthly)(?=\s)/i))) { rrule = 'FREQ=MONTHLY'; cut(m[0]); }

  if ((m = s.match(/\stonight(?=\s)/i))) { date = today; time ||= '20:00'; cut(m[0]); }
  const pre = '(?:due\\s+|on\\s+|by\\s+|this\\s+)?';
  if (date) { /* set above */ }
  else if ((m = s.match(new RegExp(`\\s${pre}(today|tod)(?=\\s)`, 'i')))) { date = today; cut(m[0]); }
  else if ((m = s.match(new RegExp(`\\s${pre}(tomorrow|tmrw|tmr)(?=\\s)`, 'i')))) { date = addDay(today, 1); cut(m[0]); }
  else if ((m = s.match(/\sin\s+(\d+)\s+(days?|weeks?)(?=\s)/i))) { date = addDay(today, Number(m[1]) * (/w/i.test(m[2]) ? 7 : 1)); cut(m[0]); }
  else if ((m = s.match(new RegExp(`\\s${pre}(next\\s+)?${DAYRE}(?=\\s)`, 'i')))) {
    const target = WD.indexOf(m[2].slice(0, 3).toLowerCase());
    const cur = DOW.indexOf(dowOf(today));
    let n = (target - cur + 7) % 7;
    if (n === 0 && !(time && time > nowT)) n = 7;
    date = addDay(today, n); cut(m[0]);
  } else if ((m = s.match(new RegExp(`\\s${pre}(${MON.join('|')})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?=\\s)`, 'i')))) {
    const y = Number(today.slice(0, 4));
    date = `${y}-${pad(MON.indexOf(m[1].toLowerCase()) + 1)}-${pad(Number(m[2]))}`;
    if (date < today) date = `${y + 1}${date.slice(4)}`;
    cut(m[0]);
  } else if ((m = s.match(new RegExp(`\\s${pre}(\\d{1,2})/(\\d{1,2})(?=\\s)`)))) {
    const y = Number(today.slice(0, 4));
    date = `${y}-${pad(Number(m[1]))}-${pad(Number(m[2]))}`;
    if (date < today) date = `${y + 1}${date.slice(4)}`;
    cut(m[0]);
  }
  if ((rrule || repeatAfter) && !date) date = today;
  if (time && !date) date = time > nowT ? today : addDay(today, 1);

  let title = s.replace(/\s+/g, ' ').trim();
  let form = null, type = 'task', status = null, parent = null, prep = [];
  const data = {};
  const courseHit = (ctx.courses || []).map((c) => {
    const code = c.title.match(/([A-Z]+)\s*(\d{3})/i);
    if (!code) return null;
    const re = new RegExp(`\\b(?:${code[1]}\\s*)?${code[2]}\\b`, 'i');
    return re.test(title) ? { c, re, code: `${code[1].toUpperCase()} ${code[2]}` } : null;
  }).find(Boolean);
  const projHit = (ctx.projects || []).find((p) => { const k = p.title.toLowerCase().split(/[\s:(]/)[0].replace(/[^a-z0-9]/g, ''); return k.length > 2 && new RegExp(`\\b${k}\\b`, 'i').test(title); });

  // Reaching out to someone you track: "DM Ada" -> task "DM Ada Lovelace", related to the person.
  const reach = title.match(/^(dm|message|msg|email|e-mail|text|ping|call|reach out to|follow up with|thank)\s+(.+)$/i);
  const who = reach && findPerson(reach[2], ctx.people || []);
  if (who) {
    title = `${reach[1].length <= 3 ? reach[1].toUpperCase() : cap(reach[1].toLowerCase())} ${who.p.title}${who.rest ? ' ' + who.rest : ''}`;
    parent = { id: who.p.id, type: 'about' };
    tags.push(...(who.p.tags?.length ? who.p.tags : ['jobs']));
  } else if ((m = title.match(/\b(OA|online assessment|hackerrank|codesignal|phone screen|recruiter call|technical interview|behavioral interview|final round|superday|interview)\b/i))) {
    type = 'event'; form = 'interview';
    const w = m[1].toLowerCase();
    data.type = /^oa$|online|hackerrank|codesignal/.test(w) ? 'OA' : /phone/.test(w) ? 'Phone screen' : /recruiter/.test(w) ? 'Recruiter call' : /behav/.test(w) ? 'Behavioral' : /final|super/.test(w) ? 'Final round' : 'Technical';
    title = title.replace(m[0], ' ').replace(/^\s*(for|with|at|@)\s+/i, '').replace(/\s+(for|with|at)\s*$/i, '').replace(/\s+/g, ' ').trim() || m[1];
  } else if ((m = title.match(/^(?:coffee chat|coffee|chat|call|meet)\s+with\s+(.+)/i))) {
    title = m[1];
    const who = (ctx.people || []).find((p) => p.title.toLowerCase() === title.toLowerCase().replace(/\s*[-—,;:].*$/, ''));
    if (date) { type = 'event'; form = 'chat'; if (who) parent = { id: who.id, type: 'about' }; }
    else { type = 'thing'; form = 'person'; status = 'to-reach'; }
  } else if ((m = title.match(/^(apply|applied)\s+(?:to|for|at)\s+(?!(?:jobs|internships?|roles|positions)\b)(.+)/i))) { form = 'application'; title = m[2]; status = /ed$/i.test(m[1]) ? 'applied' : 'wishlist'; }
  else if (courseHit && rrule) {
    type = 'event'; form = 'class'; parent = { id: courseHit.c.id, type: 'part-of' };
    tags.push(...(courseHit.c.tags || ['school']));
  } else if (courseHit || /\b(hw|homework|mp|lab|exam|midterm|final exam|quiz|pset|problem set|essay|reading)\b/i.test(title) || /\bdue\b/i.test(raw)) {
    form = 'assignment';
    if (courseHit) {
      parent = { id: courseHit.c.id, type: 'part-of' };
      tags.push(...(courseHit.c.tags || []));
      title = title.replace(courseHit.re, ' ').replace(/\s+/g, ' ').trim() || title;
    }
    title = title.replace(/\bdue\b/ig, '').replace(/\s+/g, ' ').trim();
  } else if (endTime || /\b(gym|workout|lift|run|practice|rehearsal|office hours|party|dinner|lunch|brunch|birthday|bday|hangout|meetup|concert|game|wedding|trip|flight|visit|movie|date|potluck|class|lecture|meeting|appointment|dentist|doctor)\b/i.test(title)) { type = 'event'; }
  else if (!date && (m = title.match(/^(buy|get|grab|pick up)\s+(.+)/i)) && !/\b(for|gift|present)\b/i.test(title)) { form = 'shop'; title = m[2]; data.priority = 'now'; }
  else if (projHit) { parent = { id: projHit.id, type: 'part-of' }; tags.push('projects'); }

  if (ctx.form) {
    const f = FORMS[ctx.form];
    form = f && f.type !== ctx.form ? ctx.form : null;
    type = f ? f.type : ctx.form;
    if (form !== 'assignment' && parent?.type === 'part-of' && courseHit) parent = null;
    if (form !== 'interview') delete data.type;
    if (form === 'shop') data.priority = 'now';
    status = null;
  }
  const fdef = FORMS[form || type];
  if (fdef?.prep && (m = title.match(/\s*(?:[-—,;:]\s*)?\b(?:bring|need to get|get|buy|pick up)\s+(.+)$/i)) && m.index > 0) {
    prep = m[1].split(/\s*(?:,|\band\b|&)\s*/).filter(Boolean).map(cap);
    title = title.slice(0, m.index).trim();
  }
  status ||= fdef?.statuses?.[0] ?? null;
  if (!tags.length && fdef?.tags) tags.push(...fdef.tags);
  title = title.replace(/\b(hw|mp|oa|cs|ece|math|stat)\b/gi, (w) => w.toUpperCase());
  let minutes = null;
  if (time && endTime) { const [a, b] = [time, endTime].map((t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))); minutes = b > a ? b - a : null; }
  const finalType = fdef?.type || type;
  if (rrule && !time && finalType === 'event') time = '09:00';
  if (repeatAfter && finalType === 'task') data.repeat = { after: repeatAfter };
  return { type: finalType, form, title: cap(title || raw.trim()), date: date ? date + (time ? 'T' + time : '') : null, status, tags: [...new Set(tags)], data, prep, parent, rrule: finalType === 'event' || finalType === 'task' ? rrule : null, minutes };
}

// "Ada", "ada lovelace about MLIR" -> {p, rest}. Full names first, then a unique first name.
function findPerson(text, people) {
  const low = text.toLowerCase().trim();
  const full = people.filter((p) => low === p.title.toLowerCase() || low.startsWith(p.title.toLowerCase() + ' ')).sort((a, b) => b.title.length - a.title.length)[0];
  if (full) return { p: full, rest: text.trim().slice(full.title.length).trim() };
  const first = low.split(/\s+/)[0];
  const hits = people.filter((p) => p.title.toLowerCase().split(/\s+/)[0] === first);
  return hits.length === 1 ? { p: hits[0], rest: text.trim().split(/\s+/).slice(1).join(' ') } : null;
}

function resolveTag(t, known) {
  const n = normTag(t);
  const flat = (x) => x.toLowerCase().replace(/[\s_-]/g, '');
  return known.find((k) => flat(k) === flat(n)) || known.find((k) => flat(k.split('/').at(-1)) === flat(n)) || n;
}
