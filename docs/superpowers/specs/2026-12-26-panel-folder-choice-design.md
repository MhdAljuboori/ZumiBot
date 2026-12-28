# Choosing a folder in Chrome's side panel: design

Approved 2026-12-26.

**Why.** A new chat in the side panel started in the agent's last folder, or a fresh one, with no choice. Working anywhere else meant opening ZumiBot.

**What.** After an agent is picked, a step lists the folders the chats already used, the agent's last one first, then **Fresh folder**. A search filters by path. The step is skipped for Zumi Bot (its folder is fixed) and when no folder was used yet. The server takes only those folders.

**Approaches.**
- Picked: folders already used. The panel's token lives for months; it can neither read the disk nor start a chat in a new place. A folder's first chat is started in ZumiBot.
- Also a folder browser: any folder, but every paired browser could then list the server's folders and start an agent in any of them.

**My calls.** All used folders are listed, not the app's eight, as there is no other way to reach the rest. Any agent may use any of them; before, only its own last one.

**Not in scope.** Changing an open chat's folder; making a folder; rooms from the panel.
