#!/usr/bin/env python3
"""Load CUMTD's GTFS feed into transit_cache (D1) so bus planning never calls MTD's rate-limited schedule API.

Writes: stops (parent stops [id, name, lat, lon]), svc (date -> active service_ids), tt:<stop> (timetable rows
[trip_id, route label, service_id, stop_sequence, dep_min, arr_min]) for every parent stop.
The feed covers one service period (feed_end_date in feed_info.txt); rerun when MTD publishes the next one.

Usage: python3 -I migrate/gtfs.py [--env production]   (downloads the feed, writes SQL, runs wrangler)
"""
import csv, datetime as dt, io, json, os, subprocess, sys, tempfile, urllib.request, zipfile

URL = 'https://developer.mtd.org/gtfs/google_transit.zip'
prod = '--env' in sys.argv and sys.argv[sys.argv.index('--env') + 1] == 'production'
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

raw = urllib.request.urlopen(urllib.request.Request(URL, headers={'user-agent': 'life-gtfs'})).read()
z = zipfile.ZipFile(io.BytesIO(raw))
rows = lambda f: csv.DictReader(io.TextIOWrapper(z.open(f), 'utf-8-sig'))

def mins(t):
    h, m, *_ = t.split(':')
    return int(h) * 60 + int(m)

# Parent stops (child boarding points like IU:1 roll up to IU).
parent, stops = {}, {}
for s in rows('stops.txt'):
    p = s['parent_station'] or s['stop_id'].split(':')[0]
    parent[s['stop_id']] = p
    if s['location_type'] == '1' or p not in stops:
        stops[p] = [p, s['stop_name'].split(' (')[0], round(float(s['stop_lat']), 6), round(float(s['stop_lon']), 6)]

routes = {r['route_id']: f"{r['route_short_name']} {r['route_long_name'].split(' ')[0]}".strip() for r in rows('routes.txt')}
trips = {t['trip_id']: (routes.get(t['route_id'], t['route_id']), t['service_id']) for t in rows('trips.txt')}

# Active services per date, from today to the end of the feed.
cal = list(rows('calendar.txt'))
ex = {}
for r in rows('calendar_dates.txt'):
    ex.setdefault(r['date'], []).append((r['service_id'], r['exception_type']))
today = dt.date.today()
end = max(dt.datetime.strptime(c['end_date'], '%Y%m%d').date() for c in cal)
days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
svc = {}
d = today
while d <= end:
    k = d.strftime('%Y%m%d')
    on = {c['service_id'] for c in cal if c['start_date'] <= k <= c['end_date'] and c[days[d.weekday()]] == '1'}
    for sid, typ in ex.get(k, []):
        (on.add if typ == '1' else on.discard)(sid)
    svc[d.isoformat()] = sorted(on)
    d += dt.timedelta(days=1)

tt = {}
for r in rows('stop_times.txt'):
    t = trips.get(r['trip_id'])
    if not t:
        continue
    tt.setdefault(parent.get(r['stop_id'], r['stop_id']), []).append(
        [r['trip_id'], t[0], t[1], int(r['stop_sequence']), mins(r['departure_time']), mins(r['arrival_time'])])

expires = int((dt.datetime.combine(end, dt.time()) + dt.timedelta(days=1)).timestamp() * 1000)
q = lambda s: "'" + s.replace("'", "''") + "'"
put = lambda k, v: f"INSERT OR REPLACE INTO transit_cache (key, val, expires) VALUES ({q(k)}, {q(json.dumps(v, separators=(',', ':')))}, {expires});\n"
with tempfile.NamedTemporaryFile('w', suffix='.sql', delete=False) as f:
    f.write("DELETE FROM transit_cache WHERE key LIKE 'tt:%' OR key = 'svc';\n")
    f.write(put('stops', list(stops.values())))
    f.write(put('svc', svc))
    for k in stops:
        tt.setdefault(k, [])  # stops with no service still get a (empty) row so nothing falls back to the API
    for k, v in tt.items():  # chunked: one SQL statement must stay under 100 KB
        chunk, size, n = [], 0, 0
        for r in v:
            chunk.append(r); size += len(json.dumps(r)) + 1
            if size > 80000:
                f.write(put(f'tt:{k}#{n}', chunk)); chunk, size, n = [], 0, n + 1
        if chunk or n == 0:
            f.write(put(f'tt:{k}#{n}', chunk))
    path = f.name
print(f'{len(stops)} stops, {len(tt)} timetables, {len(svc)} service days through {end}; {os.path.getsize(path) // 1024} KB SQL')
db = 'life-prod-v2' if prod else 'life-v2'
subprocess.run(['npx', 'wrangler', 'd1', 'execute', db, '--remote', '--file', path, *(['--env', 'production'] if prod else [])], cwd=root, check=True)
os.unlink(path)
