mkdir -p .claude .slice/plans/20261201-csv-export
printf '{"agentBranch": "agent", "testCommand": "npm test", "maxTurns": 400}\n' > .claude/slice.json
p=.slice/plans/20261201-csv-export
printf '# CSV export\n\nType: cli\n' > $p/spec.md
printf '{"features": [{"id": "f1", "title": "Export a list as CSV", "steps": ["Run `csvx list.json`", "Sees CSV"], "passes": false}]}\n' > $p/features.json
printf '{"state": "running"}\n' > $p/state.json
