// Static configuration: item kinds, default gym plan, shelf-life presets, outreach templates.

export const KINDS = {
  task: {
    label: 'Task', title: 'Task', statuses: ['todo', 'done'], date: 'Due', check: true, sessions: true, prep: true, primary: [],
    fields: [['location', 'Where', 'loc'], ['minutes', 'Length (min)', 'number'], ['area', 'Area', 'select', ['life', 'gym', 'food', 'jobs', 'school']], ['notes', 'Notes', 'textarea']],
  },
  event: {
    label: 'Event', title: 'Event', statuses: ['upcoming', 'done'], date: 'When', check: true, prep: true, primary: ['location'],
    fields: [['location', 'Where', 'loc'], ['minutes', 'Length (min)', 'number'], ['notes', 'Notes', 'textarea']],
  },
  app: {
    primary: ['role', 'link'],
    label: 'Application', title: 'Company', statuses: ['wishlist', 'applied', 'oa', 'interview', 'offer', 'rejected', 'ghosted'], date: 'Next deadline',
    fields: [['role', 'Role'], ['link', 'Posting link', 'url'], ['applied', 'Applied on', 'date'], ['notes', 'Notes', 'textarea']],
  },
  jobevent: {
    label: 'OA / Interview', title: 'Company', statuses: ['upcoming', 'done'], date: 'When', check: true, sessions: true, prep: true, primary: ['type'],
    fields: [['type', 'Type', 'select', ['OA', 'Phone screen', 'Technical', 'Behavioral', 'Final round', 'Recruiter call']], ['location', 'Where', 'loc'], ['minutes', 'Length (min)', 'number'], ['link', 'Link', 'url'], ['prep', 'Prep plan', 'textarea'], ['notes', 'Notes', 'textarea']],
  },
  startup: {
    primary: ['contact', 'hook'],
    label: 'Startup to email', title: 'Startup', statuses: ['idea', 'drafted', 'sent', 'followed-up', 'replied', 'dead'], date: 'Follow up on',
    fields: [['contact', 'Founder / contact'], ['email', 'Email'], ['link', 'Website', 'url'], ['hook', 'Why them (one specific line)', 'textarea'], ['notes', 'Notes', 'textarea']],
  },
  person: {
    prep: true, primary: ['company', 'ask'],
    label: 'Person', title: 'Name', statuses: ['to-reach', 'messaged', 'scheduled', 'chatted', 'thanked'], date: 'Next step / chat time',
    fields: [['company', 'Company'], ['role', 'Role'], ['location', 'Where', 'loc'], ['minutes', 'Length (min)', 'number'], ['how', 'How you found them'], ['link', 'LinkedIn / email'], ['ask', 'What you want to learn', 'textarea'], ['notes', 'Chat notes', 'textarea']],
  },
  goal: {
    label: 'Goal', title: 'Goal', statuses: ['active', 'done'], date: 'By', dateOnly: true, primary: ['metric', 'target'], noRemind: true,
    fields: [['metric', 'Track it by', 'select', ['manual', 'weight lost (lb)', 'gym days / week', 'hangouts / week', 'applications', 'new recipes / week']], ['target', 'Target', 'number'], ['progress', 'Progress (manual goals)', 'number'], ['notes', 'Notes', 'textarea']],
  },
  friend: {
    label: 'Friend', title: 'Name', statuses: null, date: 'Next check-in', dateOnly: true, primary: ['every'], noRemind: true,
    fields: [['every', 'Check in every', 'select', ['day', '3 days', 'week', '2 weeks', 'month']], ['action', 'Reminder says', 'select', ['Check in with', 'Call', 'Text']], ['time', 'Remind at', 'time'], ['contact', 'Phone / handle'], ['notes', 'Notes (what\'s going on with them)', 'textarea']],
  },
  class: {
    primary: [],
    label: 'Class', title: 'Class', statuses: ['active', 'done'],
    fields: [['location', 'Room / building', 'loc'], ['link', 'Course site', 'url'], ['notes', 'Notes', 'textarea']],
  },
  assignment: {
    label: 'Assignment', title: 'Assignment', statuses: ['todo', 'doing', 'done'], date: 'Due', check: true, sessions: true, primary: ['class'],
    fields: [['class', 'Class', 'class'], ['location', 'Where', 'loc'], ['link', 'Link', 'url'], ['notes', 'Notes', 'textarea']],
  },
  project: {
    sessions: true, primary: ['next'],
    label: 'Project / OSS', title: 'Project', statuses: ['idea', 'active', 'pr-open', 'merged', 'paused'], date: 'Next milestone',
    fields: [['type', 'Type', 'select', ['project', 'oss', 'research']], ['link', 'Repo / PR link', 'url'], ['next', 'Next step'], ['notes', 'Notes', 'textarea']],
  },
  pantry: {
    primary: ['qty', 'where'], noRemind: true,
    label: 'Food on hand', title: 'Item', statuses: ['in', 'out'], date: 'Use by', dateOnly: true,
    fields: [['qty', 'Amount', 'qty'], ['where', 'Where', 'select', ['fridge', 'freezer', 'pantry']], ['notes', 'Notes', 'textarea']],
  },
  shop: {
    primary: ['store', 'qty'],
    label: 'To buy', title: 'Item', statuses: ['need', 'bought'], check: true,
    fields: [['store', 'Store', 'place'], ['qty', 'Amount', 'qty'], ['priority', 'Priority', 'select', ['now', 'soon', 'later']], ['where', 'Keep in', 'select', ['fridge', 'freezer', 'pantry', 'gear']], ['shelf', 'Lasts (days)', 'number'], ['notes', 'Notes', 'textarea']],
  },
  meal: {
    primary: ['ingredients', 'steps'],
    label: 'Meal', title: 'Meal', cuisines: ['indian', 'mexican', 'italian', 'american', 'asian'], statuses: null,
    fields: [['cuisine', 'Cuisine', 'select', ['indian', 'mexican', 'italian', 'american', 'asian']], ['ingredients', 'Ingredients (comma separated, add "?" for optional)', 'list'], ['minutes', 'Time (min)', 'number'], ['servings', 'Servings', 'number'], ['kcal', '~kcal per serving', 'number'], ['protein', '~protein g per serving', 'number'], ['steps', 'Steps (one per line)', 'textarea'], ['source_url', 'Recipe link', 'url'], ['notes', 'Notes', 'textarea']],
  },
};

// What the + button offers, in order.
export const PICK = [
  ['task', 'check'], ['event', 'star'], ['assignment', 'doc'], ['jobevent', 'jobs'],
  ['app', 'send'], ['person', 'person'], ['startup', 'rocket'], ['shop', 'cart'],
  ['friend', 'people'], ['goal', 'target'], ['pantry', 'box'], ['project', 'code'], ['meal', 'food'], ['class', 'cap'],
];

export const REMIND = [['', 'Default'], ['none', 'No reminder'], ['0', 'At the time'], ['15', '15 min before'], ['60', '1 hour before'], ['180', '3 hours before'], ['1440', '1 day before']];
export const PREP_LEAD = [['night', 'Night before (8pm)'], ['morning', 'Morning of (9am)'], ['180', '3 hours before'], ['1440', '1 day before'], ['2880', '2 days before']];

export const DONE = new Set(['done', 'rejected', 'ghosted', 'dead', 'thanked', 'merged', 'out', 'bought', 'offer', 'paused']);

// When a status changes, optionally push the date forward so a follow-up shows up on the calendar.
export const FOLLOWUP = {
  startup: { sent: 5, 'followed-up': 7 },
  person: { messaged: 5, chatted: 0 },
  app: { applied: null },
};

export const SHELF = [
  ['Raw chicken / turkey (fridge)', 2, 'fridge'],
  ['Cooked leftovers / meal prep', 4, 'fridge'],
  ['Cooked rice', 4, 'fridge'],
  ['Opened can (beans, etc.)', 4, 'fridge'],
  ['Eggs', 21, 'fridge'],
  ['Opened Greek yogurt', 10, 'fridge'],
  ['Opened shredded cheese', 14, 'fridge'],
  ['Opened salsa / sauce jar', 14, 'fridge'],
  ['Tortillas / bread', 14, 'pantry'],
  ['Fresh fruit / spinach', 5, 'fridge'],
  ['Anything frozen', 90, 'freezer'],
  ['Dry goods / cans unopened', 365, 'pantry'],
];

export const DEFAULT_GYM = {
  start: '2026-11-16',
  lift_days: ['TU', 'TH', 'SA', 'SU'],
  cardio_days: [],
  time: '17:00',
  minutes: 55,
  place: 'CRCE',
  names: { A: 'Upper', B: 'Lower' },
  short: { A: 'Upper', B: 'Lower' },
  about: { A: 'Chest, back, shoulders, arms', B: 'Quads, hamstrings, glutes, core' },
  order: ['A', 'B'],
  first: 'A',
  sessions: {
    A: [
      { name: 'Machine chest press', sets: '3 × 8–12', video: 'sqNwDkUU_Ps', by: 'PureGym', cue: 'Iso-lateral chest press works great here. Handles at mid-chest, push out in 1 s, back in 2–3 s with a deep stretch.' },
      { name: 'Lat pulldown', sets: '3 × 8–12', video: 'AOpi-p0cJkc', by: 'SilverSneakers', cue: 'Cable pulldown or the iso-lateral front pulldown. Let your arms stretch up fully, then pull to your upper chest, elbows down.' },
      { name: 'Machine shoulder press', sets: '2 × 8–12', video: 'TnhIyp4kmO8', by: 'PureGym', cue: 'Pin machine or iso-lateral shoulder press. Handles at shoulder height, press up without shrugging, lower slowly.' },
      { name: 'Seated cable row', sets: '3 × 8–12', video: 'vwHG9Jfu4sw', by: 'Max Euceda', cue: 'Cable row or the iso-lateral row. Sit tall, reach forward for the stretch, pull to your belly button, squeeze your shoulder blades.' },
      { name: 'Cable bicep curl', sets: '2 × 10–12', video: 'NFzTWp2qpiE', by: 'Fit Father Project', cue: 'Cable station with a straight bar or handles. Elbows pinned at your sides, curl up, lower slowly all the way.' },
      { name: 'Tricep rope pushdown', sets: '2 × 10–15', video: 'kiuVA0gs3EI', by: 'LIVESTRONG', cue: 'Elbows tucked, push down and spread the rope at the bottom, come back up slowly.' },
      { name: 'Incline treadmill walk', log: 'incline / mph / min, e.g. 6 / 3.0 / 10', sets: '10 min', video: 'NAsObfFJXvE', by: 'Live Lean TV', cue: 'Cooldown. Incline 5–8, ~3.0 mph. Don\'t hold the handrails.' },
    ],
    B: [
      { name: 'Iso-lateral leg press', sets: '3 × 8–12', video: 'S42M17Wc0O4', by: 'Tri Cities Gold\'s Gym', cue: 'Hammer Strength plate-loaded leg press. Start with one 25 or 45 lb plate per side. Feet shoulder width, lower until knees are ~90°, push through your heels. Do both legs together.' },
      { name: 'Leg curl machine', sets: '3 × 10–12', video: 'LIoUWOdHCp4', by: 'Life Fitness', cue: 'Iso-lateral kneeling leg curl, or any seated/lying leg curl. Knee lined up with the pivot, curl your heel up, lower slowly.' },
      { name: 'Leg extension machine', sets: '2 × 12–15', video: 'swZQC689o9U', by: 'David Duncan', cue: 'Iso-lateral or pin-loaded, either works. Knees lined up with the pivot. Straighten, pause, lower slowly.' },
      { name: 'Calf press on the leg press', sets: '2 × 12–15', video: 'PYZY00hI43w', by: 'Colossus Fitness', cue: 'Same leg press: balls of your feet on the bottom edge of the platform, legs almost straight. Push with your toes, stretch back down slowly.' },
      { name: 'Hip abductor machine', sets: '2 × 12–15', video: 'OjI5OpV6IWA', by: 'Colossus Fitness', cue: 'Sit with the pads on the outside of your knees. Push your knees out against the pads, pause, let them come back in slowly. Works your glutes.' },
      { name: 'Ab crunch machine', sets: '3 × 10–15', video: 'NpjB_rp756Y', by: 'Life Fitness', cue: 'Sit in, hold the handles or pads, and curl your chest toward your hips using your abs, not your arms. Come back up slowly.' },
      { name: 'Incline treadmill walk', log: 'incline / mph / min, e.g. 6 / 3.0 / 10', sets: '10 min', video: 'NAsObfFJXvE', by: 'Live Lean TV', cue: 'Cooldown. Incline 5–8, ~3.0 mph. Don\'t hold the handrails.' },
    ],
  },
  intro: { video: 'ogSfK4fPCwk', by: 'LeanBeefPatty', title: 'Basic gym machine rundown for beginners (10 min, watch before your first session)' },
  cardio: 'No separate cardio. Every session ends with a 10-min incline walk as a cooldown, and the 15-min walk each way to the gym counts toward your steps.',
  rules: [
    'Upper → Lower → rest → Upper → Lower. Four days hits every muscle twice a week, which is the sweet spot for growth.',
    'First time doing an exercise: start light, find a weight where 10–12 reps is hard but clean. That\'s your baseline.',
    'Stop each set 1–2 reps before you\'d fail. When you hit the top of the rep range on every set, add the smallest weight jump next time.',
    'Control the lowering part and get a full stretch at the bottom. That matters more than heavy weight.',
    'Warm up 5 min, one light set of the first exercise, rest 1–2 min between sets.',
    'Sore or wiped out? Still go, do the session lighter. Missed a day? Just do the next one in the rotation.',
  ],
};

export const DEFAULT_TARGETS = { people: 5, startups: 3, apps: 10, hangouts: 2 };
export const EVERY_DAYS = { day: 1, '3 days': 3, week: 7, '2 weeks': 14, month: 30 };

export const PLAYBOOK = {
  steps: [
    ['Find people', 'LinkedIn search "<company> University of Illinois", filter to people 1–3 years into their careers (they reply most). For startups: YC directory (filter by hiring + location/remote), HN "Who\'s Hiring", and the job watcher inbox.'],
    ['Connect with a short note', 'Keep it under 200 characters. Mention one real thing about them or their team. Don\'t ask for a referral yet.'],
    ['Ask for 15 minutes', 'Once they accept, ask for a 15-minute chat and offer 2–3 specific time windows. Mark them "messaged"; the app reminds you to follow up in 5 days.'],
    ['Prep for 10 minutes', 'Write down 3 questions in the "What you want to learn" field. Skim their LinkedIn and anything their team has published.'],
    ['Run the chat', 'Ask how they got there, what their team actually works on, and what they\'d do in your shoes. Stay within the time. At the end, ask: "Is there anyone else you think I should talk to?"'],
    ['Same-day thank-you', 'Mark them "chatted" and the app puts a thank-you on today\'s list. Mention one specific thing they said. If it went well and there\'s a matching role, ask about a referral in that message or the next one.'],
    ['Keep in touch', 'Set the date about 6 weeks out and send a short update ("took your advice on X, got an OA at Y").'],
  ],
  templates: [
    ['LinkedIn connection note', 'Hi {name}, I\'m a CS student at UIUC working on {thing}. Your work on {team/project} at {company} caught my eye. Would love to connect and hear how you got there.'],
    ['Ask for a chat', 'Thanks for connecting, {name}! I\'m recruiting for summer SWE internships and would really value 15 minutes of your perspective on {company/team}. Would any of these work: {time 1}, {time 2}, {time 3} (Central)? Happy to work around your schedule.'],
    ['Cold email to a startup', 'Subject: UIUC CS student, {specific thing} at {startup}\n\nHi {first name},\n\nI\'ve been following {startup} since {specific: launch / HN post / feature}. {One sentence on why it matters to you.}\n\nI\'m a CS student at UIUC. I {most relevant thing: built a compiler (cherimoya) / work on infra for CS 341 / contribute to DragonflyDB}. I think I could help with {concrete area they need}.\n\nWould you be open to me interning with you this summer? I\'m happy to start with a short take-home or a small trial project. Resume attached.\n\nThanks,\nAdi'],
    ['Follow-up (5 days later)', 'Hi {first name}, bumping this in case it got buried. Still very interested in {startup}; happy to start with a small trial project if that\'s easier than a full internship conversation.'],
    ['Thank-you after a chat', 'Thanks again for the time today, {name}. Your point about {specific thing} was really useful, and I\'m going to {action you\'ll take}. I\'ll keep you posted on how recruiting goes.'],
    ['Referral ask', 'Hi {name}, I\'m applying to {role} ({link}) and after our chat it feels like a great fit. Would you be comfortable referring me? Resume attached, plus a 2-line summary you can paste: {summary}. No worries at all if not.'],
  ],
};
