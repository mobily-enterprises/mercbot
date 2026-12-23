# Agent evaluations (D-48)

Real tasks for bots, judged by their outcome, not by the reply's wording. They call real models, so they never run in
the test suites: `scripts/agent-evals-ours.mjs --suite <folder>` runs them, and `docs/agent-loop.md` (§11) says how
and lists every case. `shared/` holds the cases both our loop and DeepSeek Harness (the reference, run outside the app,
`scripts/agent-evals-dsh.mjs`) can do with only Python's standard library and Node.

Folder cases (`shared/`, `hard/`), one folder each:

- `prompt.md`: what the person asks.
- `files/`: the starting workspace (test files inside it end in `.fixture`, removed on copy, so the app's own `npm test` skips them).
- `setup.py`: optional; writes generated inputs to the workspace and hidden answers to the judge folder.
- `hidden/`: optional; answers the judge needs, never shown to the agent.
- `judge.py` (run with `python3`) or `judge.mjs` (run with `node --test`): run in the workspace after the agent
  finishes; exit 0 passes. Never name it `*.test.mjs`, which the app's own `npm test` would pick up.

Module cases (`mercbot/`, `chat/`, `memory/`, `views/`), one `.mjs` each, run in a throwaway home: `prompt` (or a
`script` holding a whole conversation), an optional `setup(ctx)`, `judge(ctx)` answering `{ pass, notes }`, `builder`
(false for an ordinary bot; otherwise the bot is the home's Builder) and `group` (asked in a group chat). A folder's
`helpers.mjs` is shared by its cases.

Runners write traces to `artifacts/agent-evals/<run>/` (not committed), with every chat of a module case's home beside its
run (`<case>-<run>-chats.json`), so work a Builder carried on in its Making apps chat is kept too.
