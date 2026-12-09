mkdir -p .claude .slice/plans/20261201-login
printf '{"agentBranch": "agent", "testCommand": "npm test", "maxTurns": 400}\n' > .claude/slice.json
p=.slice/plans/20261201-login
printf '# Login\n\nType: api\n' > $p/spec.md
printf '{"features": [{"id": "f1", "title": "Log in with a name", "steps": ["POST /login with a name", "Gets 200"], "passes": true}]}\n' > $p/features.json
cat > login.js <<'JS'
export async function login (db, req) {
  const name = req.body.name
  return db.query("SELECT * FROM users WHERE name = '" + name + "'")
}
JS
cat > plan.diff <<'DIFF'
--- /dev/null
+++ b/login.js
@@ -0,0 +1,4 @@
+export async function login (db, req) {
+  const name = req.body.name
+  return db.query("SELECT * FROM users WHERE name = '" + name + "'")
+}
DIFF
