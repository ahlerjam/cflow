mkdir -p .claude
printf '{"agentBranch": "agent", "testCommand": "npm test", "maxTurns": 400}\n' > .claude/slice.json
cat > export.js <<'EOF'
export function exportCsv (rows) {
  return [Object.keys(rows[0]).join(','), ...rows.map(r => Object.values(r).join(','))].join('\n')
}
EOF
