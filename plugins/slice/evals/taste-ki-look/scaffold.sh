mkdir -p .claude
printf '{"agentBranch": "agent", "testCommand": "npm test", "maxTurns": 400}\n' > .claude/slice.json
cat > index.html <<'EOF'
<!doctype html>
<title>Taskly</title>
<body style="font-family: Inter; background: linear-gradient(135deg, #6366f1, #a855f7)">
<h1>🚀 Supercharge your productivity</h1>
<p>Seamlessly manage tasks with AI-powered insights.</p>
<button style="border-radius: 9999px">Get started</button>
</body>
EOF
