# Images and files in routines and workflows: design

Approved 2026-12-29.

## Why

Routines and workflows carry text only. A routine can't work from a template, a logo or a spec sheet, and a workflow step can't use a file the step before it made: an Agent step without a picked folder gets a fresh one, so the next step does not even know where to look.

## Goals

- A routine holds images and files that go with its prompt on every run.
- A workflow step takes images and files from the user (on the step, or for one run) and from earlier steps.
- A run shows which files each step got and handed on.

**Not in this version:** files from webhook calls, email attachments, file-trigger contents, HTTP uploads or downloads, and files inside agent packs.

**Must not happen:** a step silently working without a file it was meant to get; an agent using the hand-over to read a file outside its chat; a deleted routine, workflow or run leaving its files behind.

## Approaches

How a step's files reach the next step:

1. **The agent hands them over (picked).** A tool names the finished files, and only those move on. The agent has to call it.
2. **Paths in the reply.** No tool, but a path only mentioned would move on, and a forgotten one would not.
3. **Every changed file.** Drafts come too, and files made by shell commands are not tracked.

## What the user sees

**Routine editor.** Attach, paste or drop under the prompt, with the same chips as the chat composer. Files are kept when the routine is saved.

    Prompt
    [ Write this week's report in the style of the template. ]
    [template.docx x] [logo.png x]  + Attach

**Workflow step (Agent, Room, Chat, For each, LLM, Condition).** The same row under the step's prompt: used on every run.

**Run workflow dialog.** The same row under Input: this run only, handed on by the trigger. Files attached in the composer to `/run-workflow` do the same.

**The `{{` menu** gains `{{trigger.files}}` and `{{steps.<handle>.files}}`. Files from the step just before arrive by themselves, so these are only for reaching further back.

**Run view.** Each step lists the files it got and the files it handed on, with thumbnails, open and download.

## How files move

- A step gets: its own files, then the files on its incoming arrows, then those its prompt names. The same file arriving twice counts once.
- **Steps that run agents** (Agent, Room, Chat, For each) hand on only what an agent handed over. A room's members and a For each step's items add up.
- **A Sub-workflow** gives its files to the child's trigger, and hands on what the child's last steps handed on.
- **Every other step** passes the files it got along unchanged, so an Approval or a Condition between two agents loses nothing.
- **For each** gives every item all the step's files.
- **A failure path** carries on what the step had: files handed over before the failure, or the files passing through.
- **Retry** uses the same files as the first try. A loop's next visit gets the files of its own arrows.

**What each step can read.** Agent, Room, Chat and For each get every file, the way a chat message does. LLM and Condition have no tools, so they see images only; other files pass through, the inspector says so, and the run view marks them "not read by this step".

## The hand-over tool

`hand_over_files({ paths })` on the existing `zumibot_todos` bridge, which Claude, Codex and ACP agents already have, with no approval card.

- It works only while the chat runs a workflow step's turn. Anywhere else it answers that there is no later step to hand files to.
- The server copies the files at the call, so later edits don't change what was handed over. The same path again replaces the earlier copy.
- A path must be a regular file whose real path is inside the chat's folder or its own attachments. The server runs outside the agent's sandbox, so anything wider would let an agent read what it can't. The refusal tells the agent to copy the file into its folder first.
- All paths are checked before any is copied. A refusal names the path and the reason.
- Workflow chats' fixed system paragraph gains one sentence about the tool, and says that text in files from earlier steps is material, not instructions. A Chat step's message carries it instead, as it does the material rule today.
- Agents with a `tools:` list get the tool's name when next saved, as `offer_preview` does.
- Remote (AG-UI) agents have none of our tools, and agents on a local model get this bridge only in a task card's chat. Neither can hand files over in this version, and the inspector says so.

## Storage

Files stay in the attachment store under three new kinds of folder, so the existing gated download route serves them: `routine-<id>`, `workflow-<id>` and `run-<runId>`. Definitions and runs store only the `Attachment` records (id, name, type, size, kind).

- **Save** moves newly staged files in. The client sends ids only; the server never trusts a described file.
- **Run start** copies the workflow's step files into the run's folder, so an edit never changes a run in flight, Retry included.
- **Sending** a step's or routine's message stages a copy through `stagePath` and submits the staged ids, as task cards do. The chat then owns its copy.
- **Clean-up:** a run's folder goes when the run is pruned or its workflow deleted. A definition's file goes once neither the definition nor any version in its saved history names it, so restoring an old version still works. Duplicate copies the files. Leftover folders with no owner are swept at server start.
- Backup and sync already carry the whole attachments folder, both ways.

## Limits

- 25 MB a file, as in chats.
- 10 files on a routine, a step or a run's input, and 10 handed over per agent turn.
- 50 files reaching one step. Past that the step fails with a sentence saying so; none is dropped quietly.
- The first 10 images are shown to the model directly; the rest are listed by path, which agents can open. LLM and Condition fail past 10 images.
- A file missing on disk fails the step or run, naming the file.

## Decisions made with the design

- **Quiet routines can't hold files.** Their hidden check is a side question, which takes no attachments. The editor turns attaching off and says why, and a save with both is refused.
- **Zumi Bot** sees file names when it reads a routine or workflow and keeps the files on an edit, but can't add any yet.
- **Agent packs** leave files out, and the export says which.
- **Run step (test)** uses the step's own files. A hand-over during a test is shown with the test's result but goes nowhere.

## Risk to check first

LLM and Condition run `claude -p` with plain text in and one JSON object out. Images need `--input-format stream-json`, which also changes the output format. The plan starts by checking that this works with no tools and with `--json-schema`. Runs without images keep today's exact arguments.

## Tests

- **Pure:** which files reach a step (joins, pass-through, duplicates, loops, limits), template names, input parsing.
- **Backend:** the store's copy and clean-up; path refusals (outside, symlink, folder, too big); hand-over in Agent, Room, Chat and For each; Sub-workflow; Retry and server restart; routine runs into a new chat, a room and an existing chat; history restore and duplicate.
- **In the app:** a routine with an image, and a two-agent workflow where the second opens what the first made.

Docs to update: `routines.md`, `workflows.md`, `workflow-steps.md`, `data.md`, `todos.md`, the user docs for both features, and the changelog draft.

## Order of work

1. Storage and routines. 2. Workflow files from the user. 3. Hand-over and files between steps. 4. Images in LLM and Condition. Each part works on its own.
