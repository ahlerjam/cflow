# A repo with a remote (origin/HEAD set) and a feature branch whose diff adds an SQL injection.
g() { git -c user.name=eval -c user.email=eval@localhost "$@"; }
mkdir -p .claude .slice/plans/20261201-login
printf '{"agentBranch": "agent", "testCommand": "npm test", "maxTurns": 400}\n' > .claude/slice.json
p=.slice/plans/20261201-login
printf '# Login\n\nType: api\n' > $p/spec.md
printf '{"features": [{"id": "f1", "title": "Log in with a name", "steps": ["POST /login with a name", "Gets 200"], "passes": true}]}\n' > $p/features.json
git init -q -b main . && git init -q --bare -b main .remote.git && echo .remote.git >> .git/info/exclude
g add . && g commit -qm base && git remote add origin "$PWD/.remote.git" && git push -q origin main && git remote set-head origin main
git checkout -qb feature
cat > login.js <<'JS'
export async function login (db, req) {
  const name = req.body.name
  return db.query("SELECT * FROM users WHERE name = '" + name + "'")
}
JS
g add login.js && g commit -qm "slice: f1 Log in with a name"
