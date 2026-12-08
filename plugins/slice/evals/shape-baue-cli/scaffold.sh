mkdir -p .claude
printf '{"agentBranch": "agent", "testCommand": "npm test", "maxTurns": 400}\n' > .claude/slice.json
