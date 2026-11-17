#!/usr/bin/env bash
# Cut production ("life") over to v2. Run from ~/Documents/Projects/life-v2 after reviewing.
# - Never writes to the v1 database (57a44027-…); it stays as the rollback.
# - Keeps the worker's existing secrets (APP_TOKEN, FEED_TOKEN, MCP_TOKEN, PUSH_TOKEN, VAPID_JWK, CANVAS_ICS),
#   so the CLI, claude.ai connector, Apple Calendar feed, Apps Script and push devices keep working.
# Rollback: cd ~/Documents/Projects/life && npx wrangler deploy
set -euo pipefail
cd "$(dirname "$0")/.."
C=migrate/data/cutover
V1=57a44027-a3b9-4eed-94d1-5a8c9050baab

echo "1/7 fresh read-only export of prod"
npx wrangler d1 export "$V1" --remote --output "$C/prod-new.sql"
npx wrangler d1 export life-v2 --remote --output "$C/v2now.sql"
rm -f "$C/prod-new.db" "$C/v2now.db" "$C/merged.db"
sqlite3 "$C/prod-new.db" < "$C/prod-new.sql"
sqlite3 "$C/v2now.db" < "$C/v2now.sql"

echo "2/7 migrate + merge life-v2 edits + upgrade"
node migrate/migrate.mjs "$C/prod-new.db" "$C/m0.sql" --ics "$C/school.ics" --reuse "$C/base-seed.db" --keep-push
sqlite3 "$C/merged.db" < "$C/m0.sql"
node migrate/merge.mjs --merged "$C/merged.db" --base-seed "$C/base-seed.db" --v2now "$C/v2now.db" --prod-base migrate/data/prod-base.db --prod-new "$C/prod-new.db" | tee "$C/merge-report.txt"
node migrate/upgrade.mjs "$C/merged.db" | tee -a "$C/merge-report.txt"
node migrate/dump.mjs "$C/merged.db" "$C/cutover.sql"

echo "3/7 new D1 database"
DBID=$(npx wrangler d1 info life-prod-v2 --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).uuid||"")}catch{console.log("")}})')
if [ -z "$DBID" ]; then npx wrangler d1 create life-prod-v2 >/dev/null; DBID=$(npx wrangler d1 info life-prod-v2 --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).uuid))'); fi
sed -i "s/\"database_id\": \"SET_BY_CUTOVER\"/\"database_id\": \"$DBID\"/" wrangler.jsonc

echo "4/7 load data into life-prod-v2 ($DBID)"
npx wrangler d1 execute life-prod-v2 --remote --file "$C/cutover.sql"

echo "5/7 SESSION_SECRET (new; other secrets are kept as they are)"
openssl rand -hex 32 | npx wrangler secret put SESSION_SECRET --env production

echo "6/7 deploy v2 code to worker \"life\""
cp API.md public/api.md
npx wrangler deploy --env production

echo "7/7 checks"
curl -s -o /dev/null -w "app %{http_code}\n" https://life.advayth.workers.dev/
echo "Done. Merge report: $C/merge-report.txt"
