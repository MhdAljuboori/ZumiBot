# Selected text

Text the user selects on the page beside [Chrome's side panel](chrome-extension.md) waits as a chip over the message box and goes
with the next message.

Files: `shared/src/webSelection.ts`, `state/webSelection.ts`, `SelectionChip.tsx`; extension: `select.ts`, `selectWatch.ts`. Tests:
`frontend/tests/webSelection.test.ts`, `e2e/web-tab.e2e.mjs`.

`SelectWatch` injects `select.js` in the front tab where Chrome lets us in, and holds a port open. The script sends
the selection's words (10 000 characters at most, and the whole length); the shell adds the address, origin and path, from `tab.url`.
What is in inputs is never read, and a selection holding text drawn as dots is dropped whole. The chip follows the selection. Each has
an id, so one sent or dropped does not come back with its tab. `sendFromComposer` quotes it **after** the typed text (`withSelection`), since a command or
mention must stay first; from there it is plain message text for Undo, Edit and every engine. Page words cannot
mention a room's member (a word joiner after `@`) or open a code block. `/btw`, `/later` and the like leave the chip waiting. Not read: frames, shadow roots, PDFs.
