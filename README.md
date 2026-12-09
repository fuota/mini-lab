# Mini-Lab

Mini-Lab turns a worked physics problem into an interactive virtual laboratory: an LLM writes a small program for the
problem once, a validator checks it, and the browser then runs it for step-by-step explanations, sliders and animation
with no further model calls.

## Run it (copy and paste)

Requirements: **Node.js 20 or newer** (`node -v` to check; install from https://nodejs.org) and an internet
connection for the first install.

```bash
./run.sh            # installs dependencies the first time, then opens http://localhost:5173
```

What to try in the browser (no API key needed):

1. **Steps:** click *Next* to walk the solution; the diagram goes from the scene to the free-body diagram to components.
2. **Sliders:** drag *Incline angle* in the *What if…?* panel; every arrow, label and formula updates instantly, with no model call.
3. **Play:** click *Play* (top left), then *Play* under the picture to run the motion. Raise the friction coefficient
   to 0.8 and the app explains why the block does not move.

Press `Ctrl+C` in the terminal to stop the app.

## Other commands

```bash
./run.sh test       # full automated test suite (about 1.5 minutes, no API key needed)
./run.sh escape     # reproduces the check-escape measurement (Table 2 of the report)
```

## Generating new problems (optional, needs an API key)

*Upload new problem* and the chat edit box call an LLM, so they need a key. No key is included in this submission.

```bash
cp .env.example .env
# edit .env and fill in DEEPSEEK_API_KEY=... (the report's results use DeepSeek deepseek-chat)
./run.sh
```

Then click *Upload new problem*, paste a problem (for example *"A 2 kg block on a frictionless horizontal surface is
attached to a spring with constant 50 N/m. It is pulled 0.2 m from equilibrium and released from rest. Find the
period."*) and press *Generate*. A generation takes about 30 seconds and may retry up to 6 times.

## Code layout

| Path | Role |
|---|---|
| `src/generate.ts`, `prompts.ts`, `plan.ts`, `pipeline.ts` | Staged generation (plan, module, checks) and the retry loop |
| `src/validate.ts` | Tier 1 and Tier 2 validation |
| `src/specs/` | Tier 3 gold specification (evaluation only) |
| `src/sandbox/` | Sandboxed execution of generated code (browser iframe + Worker, Node `vm`) |
| `src/primitives/` | Drawing primitives and the library of LLM-generated ones |
| `src/modules/fixture/`, `cache/` | Saved, validated modules (the default incline problem and cached generations) |
| `src/App.tsx` and the other `.tsx` files | The browser interface |
| `server/` | Development-server route that calls the LLM (keeps the key off the browser) |
| `src/benchmark/` | The 60-problem benchmark and its results |
| `scripts/` | Command-line tools: `generate`, `sweep` (benchmark), `escape-rate`, `latency`, `metrics` |
| `logs/` | Logs of the benchmark sweeps used in the report |
