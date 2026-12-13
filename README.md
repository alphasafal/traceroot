# Version-aware signals: demo

Two ways to see the change, both built on the code in [`feat/version-aware-signals`](https://github.com/traceroot-ai/traceroot/compare/main...alphasafal:traceroot:feat/version-aware-signals).

## 1. The rollout, played through the real decision code

`rollout-demo.mts` plays one day through the branch's own code: the worker's `applyAssignment` (a finding attaches to a signal and may reopen it), core's `setSignalStatus` (a person resolves) and the digest renderer. Only Postgres is replaced, by an in-memory store that answers the same Prisma calls, so every outcome below is decided by the code under review.

The day: v1.4.2 has a bug. At 10:00 the fix merges and v1.4.3 rolls out over about 10 minutes, and the engineer resolves the signal right away. Old pods keep hitting the bug until they're replaced. At 13:00 v1.4.4 ships a real regression.

```
cd traceroot/frontend/worker      # on the feat/version-aware-signals branch, after pnpm install
npx tsx /path/to/rollout-demo.mts ../.. --json result.json
```

Output (`rollout-result.json` holds the same data):

```
=== Resolve mode: time (today) ===
10:00  resolve                                  status=resolved  fix merged, v1.4.3 starts rolling out; engineer resolves
10:02  hit  a3f9c21 on api-5  → reopened        status=open      old pod, rollout 1/6
...
10:25  resolve again                            status=resolved  on-call checks, finds old pods, resolves again
13:04  hit  c58b0e4 on api-2  → reopened        status=open      v1.4.4 regression
  reopenings: 2 (1 false alarm), resolves by a person: 2
  digest 10:02: - Payment tool times out and the agent reports success · Tool failures · 4 hits · in a3f9c21   ← false alarm
  digest 13:04: - Payment tool times out and the agent reports success · Tool failures · 8 hits · in c58b0e4

=== Resolve mode: next_version (new) ===
10:00  resolve                                  status=resolved  fix merged, v1.4.3 starts rolling out; engineer resolves
10:02  hit  a3f9c21 on api-5  → attached        status=resolved  old pod, rollout 1/6
...
13:04  hit  c58b0e4 on api-2  → reopened        status=open      v1.4.4 regression
  reopenings: 1 (0 false alarms), resolves by a person: 1
  digest 13:04: - Payment tool times out and the agent reports success · Tool failures · 8 hits · in c58b0e4

=== Guard ===
{"ok":false,"code":"refs_not_versions","refs":["main"]}
Only commit SHAs and release tags tell versions apart, and this signal's hits also carry main; resolve it without a mode
```

On `main` today, the time-mode run is the same except that the digest lines can't name a version.

## 2. Screenshots of the real components

`screenshots/` holds the branch's real `SignalDetailPanel` and `SignalStatusControl`, with the app's Tailwind theme and the Geist font. They're rendered by `ui-harness/` and shot with headless Chrome. Only the data hooks and the app shell (layout context, assistant panel, `next/link`) are stand-ins.

To re-shoot: copy `ui-harness/` to `frontend/ui/demo-harness/`, put `Geist-Variable.woff2` and `GeistMono-Variable.woff2` from the `geist` npm package (`npm pack geist`) in `demo-harness/public/`, run `npx vite --config demo-harness/vite.config.ts` from `frontend/ui`, then `python3 demo-harness/shoot.py` after setting `OUT` in it.

| File | What it shows |
|---|---|
| `dialog.png` | The resolve dialog with the new "Reopen it when" choice |
| `dialog-branch.png` | The option disabled, with the reason, when a signal's refs include a branch name |
| `status-resolved.png` | The Status block of a signal resolved in the next version |
| `versions-resolved.png` / `versions-regressed.png` | The Versions block during the rollout, and after the v1.4.4 regression |
| `panel-resolved.png` / `panel-regressed.png` | The whole panel at both moments |
