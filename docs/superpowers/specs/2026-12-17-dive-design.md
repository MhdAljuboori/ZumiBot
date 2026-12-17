# Dive: faster computer use, phases 1 and 2: design

Date: 2026-12-17. Status: draft for the user's review. Nothing is built. Phase 1 (measure) comes first, and phase 2 (batching and element targets) starts only after the phase 1 baseline report exists.

Built from the user's request, the code under `zumi-bot-server/backend/src/core/desktop/`, the architecture docs ([Computer use](../../architecture/computer-use.md), [My computer](../../architecture/my-computer.md), [Turn X-ray](../../architecture/turn-xray.md), [Jev](../../architecture/jev.md), [E2E](../../architecture/e2e.md), [Context and Compact](../../architecture/context-and-compact.md)), the computer use spec (`2026-11-04-computer-use-design.md`) and its spike (`../verification/2026-11-04-computer-use-spike.md`), plus a read-only look at the installed cua-driver 0.38.0 (see "What cua-driver gives"). What the user decided is marked **(user)**. Everything else is my call and can be changed.

## Why

The user wants ZumiBot's desktop agents to feel closer to OpenAI's Skydive: fast desktop control from a request **(user)**. Skydive itself cannot be copied: it uses a realtime video-and-voice model, and the `claude` CLI works one request and one reply at a time. OpenAI's own numbers say most of the speed users notice comes from fewer round trips (one task went from about 11 minutes to about 2). ZumiBot can change its round trips itself.

## What the code says (the request checked against the repo)

The request listed four reasons it is slow. Each was checked; three points in the request were wrong or incomplete, and the design follows the code.

1. **One model call per action. True.** Every desktop tool is its own MCP call from the CLI to `desktopBridge.ts` (the `desktopBridge.mjs` entry), so each action ends the model's request and the next action needs a new request that reads the result. Whether the model "thinks" before each one depends on the agent's effort and thinking settings, not on ZumiBot.
2. **Look, act, look, act. True, with one correction.** Every action tool requires a `stamp` (`generation`, lease `epoch`, `observationId`) and `DesktopObservations.isCurrent` accepts only the latest observation. Only `desktop_screenshot` and `desktop_window_state` make observations; `desktop_windows` and `desktop_apps` do not. So in practice an action costs a look first, and the look is a model round trip, not cua time: `get_desktop_state` takes 38–55 ms and `get_window_state` 40–50 ms (spike, section 2).
   **Correction: element targets already exist.** `desktop_window_state` already returns AT-SPI elements with ids `e1, e2, …` (`elementsOf`, at most 256), valid until the next observation, and `desktop_click` and `desktop_type` already take `element` instead of coordinates. Phase 2 does not invent element ids; it makes them cheaper (shorter rows, stable across a batch) and usable in batches and expectations.
3. **A forced card on each of the 8 action tools. True, with one correction.** `DESKTOP_ASK_RULES` (`desktopIpc.ts`) lists `desktop_click`, `_drag`, `_scroll`, `_move`, `_type`, `_key`, `_launch`, `_focus` and their `my_computer_*` twins, merged into the one `--settings` by `oneSettings` in `claudeRunner.ts`. **Correction:** a card is not shown for every action in every case. "Allow for this chat" and "Allow always for this agent" cover these tools by name, as the 2026-11-04 spec decided (its decision 3); the forced rule only makes sure each call reaches ZumiBot's permission handler instead of the CLI's auto classifier.
4. **Fixed waits. Partly true.** On **My computer** the helper in `hostPointer.ts` sleeps 200 ms in `reach()` before every pointer action (so the drawn cursor arrives first), 150 ms after a `move`, 100 ms per click count, and a 450 ms drag path; every pointer action also borrows and returns the user's pointer. On the **agent's own desktop** ZumiBot adds no sleeps: the cost there is cua's own global-input route, 530–660 ms for a pixel click (spike, section 2), and the agent's choice to take another screenshot to see whether the screen settled.

Found along the way, and used below:

- **cua-driver 0.38.0 already has batching and checks that ZumiBot does not use:** `run_steps` (up to 64 steps in one call, stop at the first failure, `wait_for`/`expect` checks, an end-of-batch `observe` that returns only what changed), `verify_state` (up to 8 predicates against one window) and `get_window_state {since}` (a diff against an earlier snapshot). Their Linux behaviour on Xvnc is not verified; the spike did not test them.
- **Take control waits for the agent's in-flight call** (`grantControl` → `leases.pause`). A batch that is one call would make Take control wait for the whole batch unless the batch yields between steps.
- **A command timeout stops the desktop.** `bounded()` abandons a call that passes `ZUMIBOT_DESKTOP_COMMAND_MS` (30 s) and stops the desktop, since a hung cua would hold the lease. A wait that simply runs out is a different thing and must not do that.
- **A gap in typed-text redaction for My computer.** The Jev risk input (`riskInput` in `chatService.ts`) and the audit log (`auditRedact.ts`, `DESKTOP_TYPE`) replace typed text with its length only for `mcp__zumibot_desktop__desktop_type`, not `mcp__zumibot_computer__my_computer_type`. So typed text on the user's own screen reaches Jev's risk hint and the audit log as written. Phase 2 has to write this rule for the new batch tools anyway; it should cover `my_computer_type` in the same change (see Open questions, 1).
- **`/btw` side answers run no tools at all.** `SIDE_GUARD_SETTINGS` is a `PreToolUse` hook that refuses every tool ("No tools in a side answer"); the desktop server is only there so the side run's tool list matches the turn's (prompt cache). Probes (scheduled checks) do not join the desktop bridge. So "the desktop server with no cards" in the request means "with every call refused".

## What was decided

1. **Phases 1–2 only (user).** Measure first, then batching with element targets. Risk-tiered approvals, long-lived processes, continuous capture, voice and realtime engines are later phases (see "Later phases").
2. **Approval: one card per batch, and no change to safety (user).** A batch is one tool call and gets one forced card that lists every step. Approving it approves exactly those steps. The "every action needs a card" rule is not loosened.
3. **A batch is one stamp (user asked for the rule; the rule is my call).** Defined in "Stamps for batches".
4. **ZumiBot runs the batch itself, step by step, and does not hand it to cua's `run_steps`** *(my call)*. Reasons: the stamp, Take control, lease and restart checks must run between steps, which one cua call cannot give; on My computer input never goes to cua (GTK drops its synthetic clicks), so `run_steps` cannot act there at all; cua's name-targeted steps act through AT-SPI and `type_text` routes that the spike showed cut non-ASCII text; and cua's step reports carry its own hint text, which ZumiBot never forwards. cua's read tools (`get_window_state {query, since}`, `verify_state`) are used for checks.
5. **Keep every existing tool (user).** `desktop_do` and `my_computer_do` are added beside the 15 (and 14) existing tools.
6. **Codex agents still get no desktop (user).** Unchanged: Codex cannot force a client approval for an MCP tool in auto mode (see [Codex agents](../../architecture/codex.md)), so the forced batch card could not hold there either.

## Goals

- A baseline report that says where the time of a desktop task goes (model, tools, cards, transport, cua, the app, the helper's waits), repeatable, and the same format for every later phase.
- Fewer model round trips per task: several actions and their checks in one call, with no look in between when the agent already knows the next steps.
- Fewer cards for the user to click: one per batch instead of one per action (the user expects 5–15× fewer).
- Waits that end when the app is ready, bounded by a hard timeout.
- No change to what reaches cua or the host helper without an approved card and a current stamp.

## Non-goals

- Risk tiers, a per-task grant, or any way for an action to run without a card that does not exist today.
- A new model, a long-lived CLI, a background executor, or anything that outlives the reply.
- Fixing the Bash path to the desktop sockets (see "Known gap that stays").
- A live view of the user's own screen.

## Anti-goals (would make it a failure even if it is faster)

- A step runs that the card did not show, or runs with different arguments.
- A step reaches cua or the host helper after Take control, a lease change, a restart or Stop.
- A remembered "Allow" quietly covers future batches the user never saw.
- Agent keys land in the user's window on My computer.
- Typed text reaches Jev, the audit log or a card line where today only its length does.
- Batches make Take control or Stop slower than they are today.

## Phase 1: measure before changing anything

### Per-action timings

Every desktop call gets a timing record with these spans (monotonic clock, ms):

| Span | From → to | Where it is recorded |
|---|---|---|
| `model` | the model request that asked for the call | already in Turn X-ray (session log line times, `xrayLogs.ts`) |
| `toBridge` | the CLI's `tool_use` (the chat item's `ts`) → the manager receives the IPC request | chat item `ts` and the manager's receive time, same machine clock |
| `queue` | manager receive → lease held (and on the host, the screen lock) | `DesktopManager.run`, around `leases.acquire` and `lock.take` |
| `start` | lease held → desktop ready (`ensure`, a lazy start or a restart) | `DesktopManager.run` |
| `refresh` | the `list_windows`/`list_apps` look-ups `execute` makes before planning | `execute` → `refresh` |
| `dispatch` | each cua call or `zumibot_pointer` call: tool name and ms, retries counted | `DesktopManager.calls` |
| `helperWait` | on the host, the helper's own sleeps inside a pointer call (the 200 ms glide, click gaps, the drag path) | the helper reports them in its reply line; `hostPointer.ts` passes them up |
| `settle` | phase 2 only: from the end of a step's action to its expectation holding or failing | the batch executor |
| `shape` | shaping and bounding the result, with the result's text and image bytes | `execute` (`shapeResult`, `boundDesktopResult`) |
| `toModel` | the manager replies → the CLI writes the tool result (the item's `doneTs`) | manager reply time and `doneTs` |
| `card` | the call's approval card wait | already in Turn X-ray (`ts` → `answeredTs`) |

"App response" is not measurable on its own without a settle signal; phase 1 records it as the time from an action's dispatch to the agent's next observation showing a change, which is the same thing the agent pays today. Phase 2's `settle` replaces it.

**Storage.** The manager keeps the record in memory and hands it to the chat service through a new `onTiming(owner, record)` dep when the call ends. The chat service writes it onto the call's tool row as one new optional field, `desktopTiming` (the same pattern as `answeredTs`: one field, nothing else stored). Matching a record to its tool row: by the MCP request's `_meta` tool use id if the CLI sends one (to be checked by a probe, Open questions, 4), else by order, which is unambiguous because one lease runs one desktop call at a time per surface. Records never hold arguments, typed text or screen content: only span names, tool names, error codes, byte counts and ms.

**Turn X-ray.** `xrayService.ts` reads `desktopTiming` from the tool rows it already reads. `XrayCall` gains an optional `desktop` breakdown; the panel draws a desktop call's bar in segments (queue, start, dispatch, helper wait, settle, shape) with the card's stripe as today, and its tooltip lists the cua calls. The summary's counts line gains "N desktop actions in M model requests" (actions per model request), and a new gap `noDesktopTiming` marks calls saved before the field existed. The three-way split (Model, Tools, Waiting on you) stays as it is; desktop spans are inside Tools.

### The benchmark

`npm run bench:dive` in `zumi-bot-server/e2e/dive/` (a new folder beside the e2e suites, since it drives the built server the same way), with a fixed task list, a checker per task, and a report.

**Tasks** (each has a deterministic checker that reads a file the app wrote, so success is never judged by a model):

| # | Task | Surface | What it exercises |
|---|---|---|---|
| T1 | Fill a GTK form (4 text fields, one Arabic, a checkbox, a drop-down) and press Submit | own | element targets, typing, a form; the fixture app writes its fields to JSON |
| T2 | In Mousepad, type a short paragraph, Save As `dive-t2.txt` in the home folder | own | keys, a file dialog |
| T3 | Rename a file in a file manager (`thunar` if installed, else the task is reported `skipped`) | own | a tree view, an inline edit, F2 |
| T4 | In Firefox, open a local fixture page, find the order number on it, copy it and paste it into Mousepad, save | own | browser, clipboard, two apps |
| T5 | Mousepad Find and Replace through the menu | own | menus, a dialog that opens and closes |
| T6 | A confirm dialog: press a button, confirm, check the result label | own | waiting for a window, `gone` checks |
| T7 | Select item 37 in a long GTK list (needs scrolling) | own | scrolling, element ids that move |
| T8 | Click the red square on a canvas with no accessibility tree | own | the pixel fallback |
| T9 | T1 on the host surface | host (throwaway display) | the pointer helper, its waits, `focus_lost` |
| T10 | T6 on the host surface | host (throwaway display) | the same |

The GTK fixture apps (form, dialog, list, canvas) and the fixture page live in `e2e/dive/apps/` and need only `python3` with `gi` (Gtk 3); a machine without it reports those tasks `skipped` rather than failing. The host tasks never use the developer's own display: they run the host adapter against a throwaway Xvnc with its own bus and `xfwm4`, the way `e2e:desktop` does (`throwawayDisplay.mjs`), with `ZUMIBOT_MODE=local` and `DISPLAY` pointing at it. Nothing installs a package; a missing program skips its tasks with the program's name.

**Modes:**

- **`--offline`**: a scripted CLI, `backend/tests/fixtures/fake-dive-claude.mjs`, built like `fake-desktop-claude.mjs`: it runs the real injected bridge from `--mcp-config`, sends `can_use_tool` for each action as the ask rules make the real CLI do, and plays a fixed script per task (looks, then actions with `{$stamp}` and `{$element: {role, label}}` placeholders it fills from the last result). No model, quota or personal `HOME`. Two backends:
  - `--fakes` (CI): fake Xvnc, `dbus-daemon` and cua-driver. Measures only ZumiBot's own overhead (bridge, IPC, manager, shaping). Checkers are replaced by the fake cua log.
  - `--stack`: the real Xvnc, XFCE parts, cua-driver and apps. Measures ZumiBot plus cua plus the app, without model variance.
  Cards are answered by the harness through the server's own RPC (`chats:setApproval`) as soon as they appear, and their wait is reported apart.
- **`--real`**: the real `claude` with the bench agent (`computerUse: true`, a pinned model, fixed effort), a fixed prompt per task. The harness answers cards through the same RPC as a user would: never `--dangerously-skip-permissions` or `bypassPermissions`, and the forced ask rules stay in place. It records wall time, model requests per task, actions per model request, looks, tokens (input, output, cache read and write, from the session logs as Turn X-ray reads them), cost, cards and their wait, and errors by code (`stale`, `focus_lost`, ...). This mode costs quota; it runs only when started by hand.

Runs: offline 10 per task, real 3 per task (cost). Each run starts from a fresh desktop and a fresh fixture state.

### Baseline report format

One JSON file per bench run (`e2e/dive/results/<date>-<mode>.json`, not committed) and one Markdown summary committed as `docs/superpowers/verification/<date>-dive-baseline.md`. Every later phase is compared against the same fields:

- **Header:** date, git sha, ZumiBot version, CLI version, cua-driver version, model and effort (real mode), machine (CPU, RAM), desktop size, mode and backend.
- **Per task:** runs, success rate, wall ms (median, p90), model requests, desktop calls (looks, actions), actions per model request, cards and card wait (reported apart, not in "machine time"), tokens and cost (real mode), errors by code.
- **Per span:** median and p90 of every span in the table above, across all calls, split by surface and by tool.
- **Time shares:** for each task, the share of wall time in model, card wait, queue, dispatch, helper wait, settle, transport (`toBridge` + `toModel`) and the rest.
- **Comparison:** when a previous report is given (`--compare <json>`), each field with its change.

## Phase 2: batching and element targets

### What cua-driver gives (checked)

Checked on the installed cua-driver 0.38.0 with `cua-driver list-tools` and `cua-driver describe <tool>`, run with no `DISPLAY` and no session bus so nothing touched the screen or started AT-SPI. Nothing was installed. The spike already recorded the element shape on Xvnc.

- `get_window_state {pid, window_id, tree_format: "elements"}` returns `elements[]` with `element_token` (`<snapshot_id>:<N>`), `element_index` (`N`), `role`, `label`, `value`, `enabled`, `selected`, `actions`, `frame` (screen px), `parent_index`, `depth`; at most 250 actionable elements by default (`max_elements`), a 1000 ms walk budget (2000 ms on a window's first read) with a partial tree flagged `truncated`. `query` projects the tree to matching rows and keeps their indices. Each new read of a window makes the older snapshot's tokens stale.
- `since: <snapshot_id> | "latest"` returns only added, changed and removed rows, a new snapshot id, and keeps each row's `[N]` "unless a `reindexed:` line says otherwise". Whether the diff also comes as structured `elements` (not only markdown) is **not verified**.
- `verify_state` checks up to 8 predicates on one window: an element by `role` and `label_contains`, with `enabled`, `selected`, `value_equals`, `exists: true` (absence cannot be proven, `exists: false` is refused), and window bounds. Results are `satisfied`, `unsatisfied` or `unknown`.
- **Focus is not reported on Linux** ("The focused element is not reported on Linux yet"). So an expectation like "#57 has focus" cannot be checked through cua in 0.38.0.
- **No event stream.** cua exposes no AT-SPI event subscription; its own `run_steps` checks poll.
- The canvas case: a window with no useful tree returns few or no elements; pixels and screenshots stay the way to act there.

### Element ids

- The id becomes cua's own index: `e<element_index>` instead of a running count. cua keeps `[N]` across `since` reads unless it says `reindexed`, so an id stays valid across the observations a batch makes inside one window. A `reindexed` line, or a different window, retires the old ids.
- Looks can return compact rows instead of JSON objects, cutting tokens: `e42 button "Send" [click] @412,300 80x24` (role, label through `visibleText`, actions, frame in the agent's pixels; value shown only when set). `desktop_window_state` gains `format: "rows" | "json"` (default `rows` once phase 2 ships; `json` keeps the current shape). Labels are cut to 80 characters in rows.
- An id still belongs to one observation: the stamp it came with. The batch rules below say how a batch carries it.
- Apps with no useful tree (canvas, games): steps take `x, y` as today, expectations fall back to pixels (`changed`, below), and results include a crop.

### The tool: `desktop_do` and `my_computer_do`

One call, one card, a short list of steps. Added to `DESKTOP_ACTION_TOOLS` (so to `DESKTOP_ASK_RULES` and the CLI probe's rule string) and to the host list through `hostName`.

```jsonc
{
  "stamp": { "generation": "…", "epoch": 3, "observationId": "…" },
  "window": 81,                         // optional default window for element targets and checks
  "steps": [                             // 1..20
    { "do": "click", "target": "e57" },
    { "do": "type",  "text": "Ada Lovelace", "target": "e58" },
    { "do": "key",   "keys": ["tab"] },
    { "do": "click", "target": "e61", "expect": [{ "window": { "title": "Confirm" } }] },
    { "do": "click", "target": { "role": "button", "name": "OK" },
      "expect": [{ "window": { "title": "Confirm" }, "gone": true }, { "text": "Saved" }] }
  ],
  "observe": "changes"                   // "changes" (default) | "none" | "screenshot"
}
```

- **Step actions:** `click` (button, count, modifiers), `type`, `key`, `scroll`, `drag`, `move`, `focus`, `launch`: the same arguments and the same mapping as the single tools (`cuaPlan` and `hostPlan` per step, unchanged), with `target` as an element id, `{role, name, nth?}` (looked up in the batch's current view of the window), or `{x, y}`. `request_user_action` and `release` are not steps.
- **Expectations** (`expect`, up to 3 per step; a step may also be only a check): `{element: {role?, name?, value?, enabled?, selected?}}`, `{id: "e57", value?, enabled?, selected?}`, `{window: {title?, app?}}`, `{text: "..."}` (any row's label or value), each with `gone: true` to wait for it to disappear, and `{changed: {x1, y1, x2, y2}}` (pixels, the fallback). `timeoutMs` per expectation, default 2000, at most 10000. **No focus expectation** in phase 2: cua cannot report focus on Linux; it is refused at validation with that reason (see Open questions, 3).
- **Validation before anything runs:** the whole batch is parsed, every step planned against the batch's starting context where it can be (element ids known, points inside the screen, apps known), and limits checked. A malformed step 4 means nothing runs.

### How the executor runs a batch

In `DesktopManager`, a new `runBatch` beside `execute`, using the same `bounded`, `calls`, `refresh`, cursor and screen-lock code:

1. Lease and (on the host) the screen lock are taken once, as for one action. The stamp is checked once (`isCurrent`). Nothing runs if it is void.
2. For each step: **gate** (below) → optional `wait_for` → the action's cua or pointer calls → the step's expectations → the step's result. A step's calls run under `bounded` with `ZUMIBOT_DESKTOP_COMMAND_MS` as today, so a hung cua still stops the desktop.
3. After a step that may change the window (any action but `move`), the executor reads the window again with `get_window_state {since: "latest", tree_format: "elements"}` to update its view and its ids, only when the next step or an expectation needs it (a pure key sequence needs no read between keys).
4. Expectations are checked with `verify_state` where it can express them (element and window predicates), else against the batch's diff view (`text`, `gone`, `id`), else with pixels (`changed`). Each check polls, woken early by the settle signal below, until it holds or its timeout passes. A check that runs out fails the step with what was found (never cua's own text: ZumiBot writes the sentence from the result's fields, `visibleText`-escaped). Running out is not a command timeout: the desktop is not stopped.
5. The first failed step stops the batch. Later steps never run.
6. At the end, one observation: by default the diff of the last window touched (`observe: "changes"`), or a screenshot when asked, or nothing. That observation becomes the agent's current observation, and its stamp is returned.

**The gate before every cua or helper call** (each step, each look-up, each check): the desktop is the same generation, the lease epoch is the same, no invalidation happened since the batch started (a new `voids` counter on `DesktopObservations` that `invalidate()` and `reset()` bump), the turn's signal is not aborted, no handoff is pending, and **no Take control is waiting** (`entry.pausing`). Any of these stops the batch before the call. So Take control waits for at most the one step in flight, not the batch: the same as today.

### Stamps for batches

- **One stamp covers the batch.** The agent's stamp is checked once at the start. The batch's own reads (between steps and in checks) do **not** replace the agent's observation while the batch runs: they live in a batch-private view (`BatchView`: the ids and tokens the executor uses), so they cannot void the batch's own stamp. When the batch ends, its last read becomes the observation and the result carries a new stamp; the old stamp is then void, as after any observation today.
- **What still voids it mid-batch:** Take control (requested or held), a lease change (another turn, `desktop_release`, lease idle), a restart (`desktop_restarted`, a new generation), Stop or turn end, a pending handoff, and anything else that calls `invalidate()` or `reset()`. The gate above checks each before every call.
- **What a void batch returns:** `{ok: false, code: "stale", reason: "user_control" | "lease" | "restarted" | "stopped", ran: 3, of: 7, changed: …}`: how many steps finished, and what the executor saw change up to then when it still knows (`changed` is left out after a restart, since cua's ids may be reused). No stamp: the agent must look again. "Stopped" is reported as today's `cancelled` to the CLI.
- **What a failed expectation returns:** `{ok: false, code: "expect_failed", ran: 3, of: 7, failed: {step: 4, phase: "expect", wanted: "window \"Confirm\"", found: "no such window after 2000 ms"}, changed: …, stamp}`. The desktop is still the agent's, so a fresh stamp comes back and the agent can carry on without another look.
- **An action error** (`focus_lost`, `no_target`, `unknown_window`, ...) stops the batch the same way, with `phase: "action"` and the existing fixed sentence for the code.
- **Nothing reaches cua or the host helper on a void stamp**: the start check covers the first call and the gate covers every later one. The one exception is the same as today: a call already in flight when Take control or Stop arrives settles under the lease before control is granted (`leases.pause` waits for it), and its result is not used.

### Waits driven by events

A step is settled when its expectation holds; the settle signal only decides when to look again, so a missing signal makes things slower, never wrong.

- **Agent's own desktop: VNC frame updates going quiet.** During a batch the manager keeps one internal RFB client on the desktop's `vnc.sock` (shared, view only, no input, a cheap 8-bit pixel format) that asks for incremental updates and notes when the last rectangle arrived and its bounds. "Quiet" is 120 ms with no update (my call; the phase 1 data sets it). The bounds also give the `changed` region and the crop. Opened at a batch's start, closed at its end.
- **My computer: XDamage, if cheap.** The Python helper already loads libX11 and libXtst through ctypes; it can load `libXdamage.so.1` and watch DamageNotify on the root window while a step settles, and report quiet and the damaged box in its reply line. If the library is missing, the helper says so at start and the executor polls instead.
- **AT-SPI events: not in phase 2.** cua does not expose them, and listening to the AT-SPI bus ourselves needs a D-Bus client in the helper or in Node that the server does not have today. The executor polls cua reads instead (each 40–50 ms on small windows) at 100 ms steps, woken early by the quiet signal. See Open questions, 5.
- **Timeouts.** Each expectation: its `timeoutMs` (default 2000, max 10000), and never past the step's `ZUMIBOT_DESKTOP_COMMAND_MS`. The whole batch: a new `ZUMIBOT_DESKTOP_BATCH_MS` (default 60000, 1000 to 600000, read in `config.ts` like the others), checked by the gate. A batch that hits it stops with `code: "batch_timeout"`, `ran`, `of` and a stamp, and does not stop the desktop.

### Both surfaces

- **Agent's own desktop:** cua-driver in desktop scope (XTest), as today; element clicks keep the AT-SPI token route with the foreground retry; typing keeps `type_text {scope: desktop}` after an element click (never the token route, which cuts non-ASCII).
- **My computer:** each pointer step goes through `hostPointer.ts` exactly as a single action does: the helper borrows the user's pointer for that step and puts it back, so the user is never locked out of their mouse for a whole batch. The screen lock is taken once for the batch. Each pointer step is aimed at the top window under its point from a fresh `list_windows` (`HOST_AIMED`, 7 ms) and that window becomes the key target, so "click a field, then type" works in one batch; keys still go only to the window the agent clicked or focused last, and `focus_lost` and `no_target` stop the batch at that step.
- **The 200 ms glide is kept for every pointer step in phase 2** *(my call)*. It is what lets the user see where the agent is about to click, and the click lands after the drawn cursor arrives. It is skipped only when the point is within 4 px of where the drawn cursor already is (no travel to show). "Once per batch" would mean holding the user's pointer across steps, which this design avoids. If phase 1 shows the glide is a large share of host tasks, shortening it is a separate decision (Open questions, 6).
- The drawn cursor follows each step (`onCursor`), and `hide` comes once at the batch's end, so the cursor does not blink out between steps.

### Approval: one card per batch

- `desktop_do` and `my_computer_do` are action tools: in `DESKTOP_ACTION_TOOLS`, so in `DESKTOP_ASK_RULES`, so forced to a card in every mode. The e2e probe's rule string grows by these two names.
- **The card lists every step.** A new `desktopBatchSummary(toolName, input)` in `shared/src/desktop.ts` returns a title ("7 steps on the desktop" / "7 steps on your computer") and one line per step, each made by the same per-action code `desktopActionSummary` uses today (split into a shared `stepLine`), so `visibleText` escaping, the ⏎ marks, "presses Enter N×" and the 200-character cut apply to every step. Element targets show the id and, when the batch's starting observation knows it, the element's role and label ("Click e61 button \"Submit\""); expectations show as a second line under their step ("then wait for window \"Confirm\""), escaped the same way. A batch whose input the summary cannot describe gets no summary and the raw Input panel, as today.
- `desktopActionSummary` returns the title for the tool row, so `toolLabel.ts` needs no change. The approval card renders `stepLine`s as a numbered list. **Show on desktop** marks every pointer step's point, numbered; **Open Desktop** stays for the own surface.
- **Approving approves exactly those steps.** The CLI sends the approved input to the bridge unchanged (ZumiBot's Allow returns the input as it was), the bridge parses that input, and the executor runs nothing that is not in it. There is no step the executor adds on its own except reads.
- **No remembered allow for batches** *(my call, needed to keep the rule)*: the card for `desktop_do` / `my_computer_do` offers Allow (once) and Deny only. "Allow for this chat" and "Allow always for this agent" are not offered, and a remembered rule for these names (from a hand-edited file) is ignored by the permission handler: allowing a tool name for a batch tool would allow any future sequence of steps unseen. The single tools keep both options as today. Risk tiers or a per-task grant are phase 3 and the user's decision.
- **Jev and the audit log:** every `type` step's `text` is replaced with its length (`<N chars>`) in the Jev risk input and in the audit record, for both batch tools, and the same rule now covers `my_computer_type` (the gap above). Expectation text is not typed text and stays as written.
- **Deny with feedback** works as today: nothing runs, and the agent gets the feedback.

### `/btw` side runs and probes

No change. A side answer refuses every tool through its `PreToolUse` guard, `desktop_do` included; the batch tools are added to the ask rules the side guard already merges. Probes never join the desktop bridge.

### Limits

- Steps per batch: 20 (cua allows 64; 20 keeps a card readable).
- Typed text: 16 KiB per step as today, 16 KiB across the whole batch.
- Expectations: 3 per step, each 2000 ms by default, 10000 at most.
- Batch time: `ZUMIBOT_DESKTOP_BATCH_MS`, default 60 s.
- Result: under the existing 48 000-character text bound (`boundDesktopResult`); `changed` rows at most 100 (cut with `truncated: true`), labels in rows at most 80 characters; an image only with `observe: "screenshot"` or as a crop of the `changed` region, under the inline image limit. Never a full screenshot by default.
- One batch at a time per desktop, as one action today (the lease).

### Which tool when (the prompt)

`desktopPrompt.ts` and the host prompt gain short guidance:

- Look first (a window state, or a screenshot for apps with no tree). Every batch needs a current stamp.
- Use `desktop_do` when you already know two or more next actions, or when one action needs a check that it worked; add an `expect` to the step whose result decides whether the rest make sense.
- Use the single tools to explore an unfamiliar screen, or for one action whose result you must see before deciding anything.
- After `expect_failed`, read `failed` and `changed` before looking again: often the result already says what happened.
- Never type passwords or codes, in a batch or not.

### Known gap that stays (restated, not fixed)

The forced card covers only the `zumibot_desktop` and `zumibot_computer` MCP paths. The agent's Bash children inherit `ZUMIBOT_DESKTOP_CAPABILITY`/`_IPC` (and the host's `ZUMIBOT_COMPUTER_*`) and, as the same user, can reach the 0600 sockets and the X cookie, so in auto mode a classifier-approved Bash command can drive a desktop. Bash approval is the boundary there. Batching does not change this; the IPC protocol gains a batch request, which the same capability already gates.

## Architecture (phase 2)

- **shared:** `shared/src/desktop.ts`: `DesktopBatch` type and `parseDesktopBatch` (limits, targets, expectations), the two tool names in the action lists, `desktopBatchSummary` and `stepLine`. `shared/src/xray.ts`: the optional `desktop` breakdown on `XrayCall`.
- **bridge:** `desktopTools.ts` gains the `do` definition (both surfaces), the rows format, and `desktopToolCommand` maps it to a batch request; the bridge sends MCP progress every 30 s during a batch (as it does for host calls and handoffs).
- **IPC:** `desktopIpc.ts` gains a `batch` request beside `run`, same capability and framing.
- **manager:** `DesktopManager.runBatch`, `BatchView` (batch-private ids and tokens), the gate, the `voids` counter on `DesktopObservations`, `onTiming`, and the internal settle watcher (`settleWatch.ts`: the RFB client for the own surface, the helper's damage reports for the host).
- **host helper:** `hostPointer.ts` reports its own sleeps and, when `libXdamage` loads, quiet and damage boxes; skips the glide when there is no travel.
- **chat service:** the batch tools get Allow and Deny only; remembered rules for them are ignored; Jev and audit redaction for every `type` step and for `my_computer_type`; `desktopTiming` on tool rows.
- **frontend:** the approval card's numbered step list and numbered Show on desktop markers; the X-ray call segments.
- **config:** `ZUMIBOT_DESKTOP_BATCH_MS`.

## Testing

**Phase 1**

- Unit: the timing record (spans, no arguments or text in it), matching records to tool rows by id and by order, X-ray segments and the counts line, `noDesktopTiming`.
- `bench:dive --offline --fakes` runs in CI as a smoke test (it must finish and produce a report); `--stack` and `--real` are run by hand.

**Phase 2: unit (vitest)**

- `parseDesktopBatch`: limits, every target and expectation shape, focus expectations refused, a bad step refuses the whole batch.
- `desktopBatchSummary`: every step line, escaping (control characters, Returns, tabs, bidi marks in typed text and in expectation text), the cut, Enter counts, an undescribable batch.
- Executor (fake instance, fake timers): steps run in order; **stop on a failed expectation** (later steps never reach the fake cua, result has `ran`, `failed`, `changed`, a fresh stamp); an action error stops the batch; **a void stamp at the start** reaches nothing; **a void stamp mid-batch** (invalidate between steps 2 and 3) stops before step 3 with `stale`; **Take control mid-batch** (`pausing` set during step 2) stops before step 3 and control is granted after step 2 settles, not after the batch; a lease change, a restart (no `changed`), Stop and turn end mid-batch; `batch_timeout` does not stop the desktop while a hung cua call still does; the batch's reads never replace the agent's observation until the end.
- Host: per-step pointer borrow and return; the screen lock taken once; `focus_lost` and `no_target` stop the batch; the glide skipped without travel; `hide` once at the end.
- Ids: `e<element_index>` stable across a `since` read; retired on `reindexed` or another window.
- Redaction: Jev input and audit record for every `type` step of both batch tools and for `my_computer_type`.
- Permission handler: no "Allow for this chat"/"Allow always" for batch tools; a remembered rule for them is ignored.

**Phase 2: fakes**

- `fake-cua-driver.mjs` learns `get_window_state {since, query}` with diff output, `verify_state`, and scripted window changes after given actions (a dialog that opens after the third click).
- `fake-xvnc.mjs` sends framebuffer updates for a scripted time after input, so the settle watcher's quiet is tested.
- `fake-desktop-claude.mjs` learns batch steps with `{$stamp}` and `{$element}` placeholders.

**Phase 2: `e2e:computer` additions**

- A batch card renders every step as a numbered list, with escaped typed text and expectation lines; Show on desktop marks numbered points; only Allow and Deny are offered.
- Allow runs all steps (the fake cua log shows exactly them, in order); Deny runs none.
- A failed expectation stops at that step (the fake cua log has no later step).
- A void stamp mid-batch: a second turn takes the lease, or the fake desktop restarts, between steps.
- Take control mid-batch: the control is granted after the step in flight, the rest never runs, the result says `user_control`.
- The CLI ask-rule probe in `npm run e2e` (real `claude`) checks `desktop_do` reaches `can_use_tool` in auto mode, as it does for the 8 tools now.

**Phase 2: real stack (by hand)**

- A spike on the real stack before the executor is built: `since` diffs in structured form, `element_index` stability across reads, `verify_state` on GTK and Firefox windows, whether any focus state shows up, RFB quiet timing and its CPU cost, `libXdamage` on the user's GNOME session. The spike's findings go in `docs/superpowers/verification/` and may change this spec's details, not its decisions.
- `bench:dive --stack` and `--real` after phase 2, compared with the phase 1 baseline.

## Docs that change when this is built (not edited now)

- `docs/architecture/computer-use.md`: the batch tool, rows format, element ids from cua's index, the stamp rule for batches, the gate, settle, limits, `ZUMIBOT_DESKTOP_BATCH_MS`, the batch card and its Allow/Deny only.
- `docs/architecture/my-computer.md`: the batch on the host (per-step pointer borrowing, one screen lock, the glide rule, `hide` once, damage reports), the `my_computer_type` redaction fix.
- `docs/architecture/turn-xray.md`: `desktopTiming`, the call segments, the counts line, `noDesktopTiming`.
- `docs/architecture/e2e.md`: `bench:dive` and its modes, the new fakes' abilities, the `e2e:computer` cases, the probe's rule string.
- Also: `docs/architecture/jev.md` (the redaction rule now covers the host and batch tools), `docs/architecture/data.md` only if the bench writes anything under the data dir (it should not), and the user docs page for computer use in `zumi-bot-docs/`.

## Later phases (named, not designed)

- **Phase 3: risk-tiered approvals or a per-task grant (user's decision).**
- One long-lived `claude` process per dive, a small-model executor, or commands that run without a model. Any of these must keep the guarantee that stdin closes at `result`, so no background task outlives the reply.
- Continuous screen capture or a ring buffer of frames.
- Voice steering mid-task, the wake word, and the kill-switch UX.
- Realtime video engines (Gemini Live, OpenAI Realtime).
- Handing own-desktop batches to cua's `run_steps`, if phase 2's numbers show ZumiBot's per-step overhead matters and the stamp and control checks can be kept.

## Left to the builder

File boundaries inside `core/desktop/`, the exact JSON of the batch result (the fields above are fixed), the RFB pixel format and request cadence of the settle watcher, the poll step (100 ms is the starting value), how the bench lays out its fixture apps, and the X-ray segment colours. Changing a decision marked **(user)** needs the user.

## Open questions for the user

1. **My computer typed text reaches Jev and the audit log today.** Only `desktop_type` has its text replaced by its length; `my_computer_type` does not. Fix it inside phase 2 (planned above), or as a small fix now, before phase 1?
2. **No "Allow for this chat" or "Allow always" for batch tools.** I took them away so one remembered rule cannot cover future batches the user never saw. Is that what you want, or should "Allow for this chat" stay for batches (it would make a chat's batches run without cards)?
3. **No focus expectations in phase 2.** cua-driver 0.38.0 does not report focus on Linux. Drop "#57 has focus" for now (planned), or have the host helper read X focus for window-level focus only?
4. **Matching timings to tool rows.** If the CLI does not send the tool use id in the MCP request's `_meta`, timings are matched by order (safe while one lease runs one call at a time). Fine, or do you want a probe to check this before phase 1 is built?
5. **AT-SPI events.** Phase 2 polls cua reads, woken by frame quiet. A real AT-SPI event listener needs a D-Bus client (in the helper or in Node) that the server does not have. Worth a later phase, or only if phase 2's numbers show polling costs real time?
6. **The 200 ms glide on My computer.** Kept per pointer step (skipped without travel). Shorten it if phase 1 shows it matters, and to what?
7. **Real-mode benchmark cost.** 10 tasks × 3 runs on a pinned model. Which model and effort should the baseline use, and is that quota fine for each phase's comparison?
8. **Steps per batch.** 20 here (cua allows 64). Is a 20-line card still easy to read for you, or should it be lower (10)?
9. **Fixture apps need `python3-gi`.** The GTK fixture tasks skip without it. Is it on both the PC and the VPS, and may the bench docs list it as an optional package (installed only by you)?
