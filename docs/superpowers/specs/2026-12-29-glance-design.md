# Glance: design

Approved 2026-12-29. **Why:** see running agents, items waiting for the user and today's spend from a phone without opening a chat.

## Counts (one definition each, computed by the server's `GlanceService`)
- **Waiting** = the Inbox's Waiting list. The Inbox gains the cards it left out: vault, screen, tab and terminal-input requests. Server: every running chat's own pending cards (each once, never again under its asker), held peer replies, workflow approvals, to-do cards with open questions, pending Coach and Autoskill offers, due reminders. A card another person must answer on their server is not ours and is not counted.
- **Running** = Mission Control's rule: agent turns (a room counts each active member), without archived and website-visitor chats.
- **Spent today** = the Usage page's total (website chats included) from local midnight (`dayOf`) in `capsTimeZone`. A running turn's cost can land only when it ends. USD, rounded to cents.
- A source that cannot be read fails the whole snapshot. A partial number is never shown.

## Slice 1: PWA
- `glance:get` and the event `glance:changed` (sent only when a number changed, debounced, and at local midnight).
- `/glance` covers the app like Mission Control: three numbers, then the 5 oldest waiting items. Loading and offline show `—`; offline also says when it was last updated. An expired session returns here after sign-in. Manifest shortcut "Glance".
- Badge: `setAppBadge(waiting)`, `clearAppBadge` at 0, feature-detected, from the main page while connected and from the service worker on push. Not in the desktop shell or presence-only pages.
- Push payload gains optional `waiting`. A worker from before it refuses unknown keys and would show only "Something needs you", so it is sent only to a device whose active worker answered a capability question (`badge` on the device record). The `paused` push carries 0, which clears the badge on sign-out. Every push still shows a notification, so the badge can be stale after an answer on another device until the next push or app open.

## Slice 2: widget
- `GET /api/glance` before the session gate (vps mode only) returns exactly `{v, running, waiting, spentToday, currency, at}`, `Cache-Control: no-store`, no CORS headers.
- Only `Authorization: Bearer <token>`: never a query or a cookie. The token opens nothing else. 32 random bytes, shown once, sha256 in `glance-tokens.json` (0600), constant-time compare, at most 5 named tokens, never synced or backed up. Own per-IP limiter for failures; 30 valid calls a minute per token. A web `Origin` is refused before the limiter counts. Log out everywhere does not revoke; Settings does.
- Settings › Phone widget: create, copy once, revoke, copy the Scriptable script (small and medium). The first run in Scriptable asks for the token and keeps it in the Keychain. A failure shows "Offline" and the last update time, no numbers. A tap opens `/glance`.
- The endpoint is documented for Android widget apps.

## Approaches
Server-side service (chosen). Page counts for itself: no count for a push with no page open. Widget reuses the session: grants far more than three numbers.

## Out of scope
Approving from the widget, chat content, several servers combined, a native app.
