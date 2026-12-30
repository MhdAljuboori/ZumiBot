---
title: Phone widget
description: See running agents, items waiting for you and today’s spend from your phone’s home screen.
sidebar:
  order: 5
---

Glance shows **Running**, **Waiting** and **Spent today** for your connected server. Open **Glance** from the command palette, or the Glance shortcut on your installed app. The page links to the five oldest items waiting for you.

Running counts each active agent in a room and leaves out archived and website visitor chats. Waiting includes approvals, questions, access requests, held peer replies, workflow approvals, task cards with questions, Coach and Autoskill offers and due reminders. A card counts once even when one agent asked another. Spent today includes website traffic, in USD, from midnight in your spending time zone. A running reply’s cost may appear when it finishes.

## iPhone with Scriptable

You need a ZumiBot server reachable from your phone and the Scriptable app.

1. Open **Settings → Phone widget** in ZumiBot.
2. Enter a device name and press **Create token**. Copy it now; it is shown only once.
3. Press **Copy script**. Create a script in Scriptable and paste it.
4. Run the script inside Scriptable once. Paste the token into its secure prompt. Scriptable keeps it in your phone’s Keychain.
5. Add a small or medium Scriptable widget to your home screen and select your script.

Tap the widget to open Glance. The widget requests a refresh after 15 minutes; your phone decides when it actually refreshes. An expired sign-in returns to Glance after you sign in.

If your server is unreachable or the token was revoked, the widget shows **Offline** and the last update time, with no numbers. It cannot approve or answer anything. To replace a token, revoke the old one, create a new one and run the script inside Scriptable again: it asks for the new token.

## Android widget apps

Use an app that can make an HTTPS GET request with a custom header. Request `/api/glance` on your ZumiBot server and set `Authorization: Bearer YOUR_TOKEN`. Keep the token in the app’s secure storage, never in the address.

The response contains `v` (1), `running`, `waiting`, `spentToday`, `currency` (USD) and `at` (update time in milliseconds). Allow at most 30 requests a minute per token. Treat a failed request as Offline and hide the numbers. A tap can open `/glance` on the same server.

## Manage access

You can have five named widget tokens. Each reads only the three numbers and their update time. Revoke a lost phone’s token under **Settings → Phone widget**. Signing out everywhere does not revoke widget tokens. Phone widgets are available for connected servers, not Local mode. Each widget describes one server.
