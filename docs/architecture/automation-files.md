# Files in routines and workflows

Images and files as input: on a routine, on a workflow step, for one run, and from one step to the next. Design: `docs/superpowers/specs/2026-12-29-routine-workflow-files-design.md`.

**Code.** `shared/src/automationFiles.ts` (folder keys, limits, `parseFiles`, `fileGoneText`), `shared/src/workflowFiles.ts` (what a step hands on and what reaches the next), `core/attachments/automationFiles.ts` (every copy, stage, prune and sweep), `core/workflows/workflowFiles.ts` (a visit's files), `core/workflows/handOver.ts` (the check on an agent's paths), `FileField.tsx` with `state/fileField.ts` (the Attach row).

**Storage.** Files lie in the attachment store under `routine-<id>`, `workflow-<id>` and `run-<runId>`, so the gated download route, Backup and sync cover them unchanged. Definitions and runs hold only `Attachment` records. The client sends ids it staged; the server reads every record from the store and never trusts a described file.

- **Save** checks every file before it commits one, so a refused save leaves all uploads staged for the next try. The editor owns the staged list (`stagedUploads`), not the field: switching steps must not drop an upload.
- **Run start** copies the step files, and the run's own, into `run-<runId>`. An edit never changes a run in flight, Retry included.
- **Sending** stages a copy, so the chat owns its own and a pruned run takes nothing from it.
- **Clean-up.** A run's folder goes with the run. A definition's file goes once neither the definition nor a version in Saved history names it. `sweepStoredOwners` removes ownerless folders at start; an unreadable or set-aside store keeps all its folders, since its owners are unknown.

**How files move.** `gatherFiles`: the step's own, then its incoming arrows', then those its prompt (or a Condition's question) names with `{{trigger.files}}` or `{{steps.<handle>.files}}`; unique by id, so two files of one name both arrive. `outFiles`: Agent, Room, Chat, For each and Sub-workflow steps hand on only `handed`; every other step passes on what it got. The files sit on the `Delivery`, fixed when the sender ended, so a later visit never changes them. A Sub-workflow gives its files to the child's trigger and takes the files of the visits whose text it takes (`endVisits`), copied before the parent's visit is settled. In fields that no model reads, the variables fill in the names only.

**`hand_over_files({ paths })`** is a tool on the `zumibot_todos` bridge (see [To-dos](todos.md)).

- The slot is found from the bridge's own chat and the running turn, never from what the agent says. A side run is refused before any tool is looked at.
- The server runs outside the agent's sandbox, so `openHandOver` allows only the chat's folder and its own attachments, and nothing in the data dir or the vault key's folder, hard links included. The bytes come from the handle that was checked, so a path swapped after the check changes nothing. All paths are checked before any is copied.
- It runs in the run's queue: at the end of a turn a call is kept whole or refused whole. The same path again replaces the earlier copy.
- Remote (AG-UI) and local-model agents have no such tool, so their prompt does not mention it and the inspector says so.

**What a model sees.** An agent's message carries files as a chat's does: the first `INLINE_IMAGES_MAX` images inline, the rest by path. LLM and Condition steps have no tools, so they get images only, over `--input-format stream-json`; a call without images keeps its old arguments byte for byte. The run view marks the rest **Not read by this step**, and they still pass on.

**Limits.** 25 MB a file; 10 on a routine, a step or a run's input; 10 handed over per agent in a step; 50 reaching one step; 10 images in an LLM or Condition call. Past a limit the step fails and says so: nothing is dropped quietly. A file missing on disk fails the step by name.

**Left out.** A quiet routine's check is a side question, which takes no files: the editor turns attaching off and a save with both is refused. Agent packs leave files out and the export names them. Zumi Bot sees file names and keeps the files on an edit, but cannot add any. **Run step** checks a hand-over and shows the names, and copies nothing.
