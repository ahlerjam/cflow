Type: api

# Todo API

## What users get
- `PORT=<port> node server.mjs` starts an HTTP API that keeps todos in memory.
- `POST /todos` with `{"title": "..."}` creates a todo and answers 201 with `{"id": <number>, "title": "...",
  "done": false}`.
- `GET /todos` answers 200 with the list.

## Decisions
- Node.js `node:http` without dependencies.

## Quality bar
- Every answer is JSON.

## Access
None.
