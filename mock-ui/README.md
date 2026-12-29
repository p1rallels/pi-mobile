# pi-web mock ui

standalone clickable 1:1 shell for fast ui iteration. it copies the real pi-web html/css chrome and uses fake browser-only state. it does not call pi-web, caddy, tailscale, webauthn, or any backend api.

## run locally

```bash
cd mock-ui
bun run start
```

open:

```text
http://127.0.0.1:8787
```

## open it on your phone with a quick cloudflare tunnel

in one terminal:

```bash
cd mock-ui
bun run start
```

in another terminal:

```bash
cloudflared tunnel --url http://127.0.0.1:8787
```

open the generated `https://*.trycloudflare.com` url on your phone.

if `cloudflared` is missing on macos:

```bash
brew install cloudflared
```

## what is clickable

- host switching in the sidebar
- session switching
- mobile drawer open/close
- new mock session
- model and thinking sheets
- viewer/controller toggle
- takeover/release/abort buttons
- quick prompt chips
- composer send
- `/compact` command with compacting spinner, esc cancellation, and expandable compaction summary
- expandable tool cards

state is local only and stored in `localStorage` so refreshes keep your last mock selection. keep `index.html` and `styles.css` visually aligned with `../public/` when changing the real app chrome.

## reset state

open devtools and run:

```js
localStorage.clear()
location.reload()
```

## canvas prototype

`http://127.0.0.1:8787/canvas.html` runs the real canvas engine (`../public/app/canvas/`, served under `/public/`) with fake panes that stream like working sessions. it's where the feel and the perf of the laptop canvas view get tuned. run it through the relay sandbox when working unattended (`~/.pi-relay/infinite/bin/sandbox bun mock-ui/server.ts`).

knobs (query string):

- `tiles=N`: number of tiles (default 12)
- `streaming=K`: how many of them stream (default a third)
- `rate=R`: deltas per second per streaming tile (default 30)
- `offscreen=stream`: keep streaming tiles that are offscreen (by default they pause, like the real view drops their streams)
- `fps=0`: hide the frame meter (fps, p95 frame time, long tasks)
- `seed=S`: different fake content; `reset=1`: forget the stored camera

gestures: pinch or ctrl+wheel zooms at the cursor (20-200%), wheel on empty canvas and cmd+wheel anywhere pan, drag empty canvas or cmd+drag anywhere pans, drag a title bar to move a tile, its right/bottom edge or corner to resize, double-click empty canvas for a new tile, esc aborts the focused tile. `window.__canvasMock` exposes the canvas for the e2e and perf harness.

## simple layout (non-technical teammates)

`http://127.0.0.1:8787/simple.html` is a clickable Claude-style layout for people who don't code, shaped for a shared
server where everyone signs in with their work Google account and gets their own private workspace (one sandbox per
person, so a mistake in one can't reach anyone else). Nothing about the person, the company or the data is written into
the UI: it all comes through one backend seam.

- **`simple/backend/contract.js`**: the one shape the UI talks to. Chat is pi-web's own wire format (`agent_event`,
  `state_patch`, `extension_ui_request` in; `prompt` / `abort` / `set_model` commands and `ui-response` out); what pi-web
  doesn't send yet is proposed there as `x_*` fields. Every other service (sign-in, team, workspace, files, people's own
  accounts, routines, double-check) has a capability flag: off means the UI hides that feature.
- **`simple/backend/mock.js`** (default): sample data and scripted answers from `simple/backend/fixtures.js` (a made-up
  company and company systems), played out as pi-web events.
- **`simple/backend/piweb.js`**: pi-web's real endpoints (`/api/sessions`, `/events`, `/command`, `/ui-response`,
  `/api/models`); services the server doesn't have yet are off. Open `simple.html?backend=piweb` on a pi-web origin.
- **Who you are** comes from the sign-in (the mock asks for a name and work email in place of Google); a missing name is
  worked out from the email, the company name from the email's domain unless configured
  (`localStorage["pi-simple.brand"] = {"name", "logo"}`), and anything unknown shows a neutral placeholder.
- **Try a backend without some services:** `localStorage["pi-simple.mockCaps"] = '{"team": false, "workspace": false}'`.

- **Sign in with Google** (the server's front door), then "getting your private workspace ready". `?signin=1` shows it
  again; Settings → Sign out too.
- **Home:** one "what do you need?" box and task cards. `/` picks an agent or skill, `@` one of your apps.
- **Plain-language steps** instead of tool calls, a progress / files / tools panel, Stop mid-answer (or Esc), and
  Settings → Show technical details for the exact calls.
- **Approve before change, and undo after:** a Sheet or Excel update shows the exact cells and waits for Approve;
  once made, **Undo changes** puts the previous values back.
- **Your private workspace** (sidebar, bottom): what it is, storage, how long files are kept, **Restart** (fixes
  stuck or slow; chats and files stay) and **Restore my files** to an earlier time (newer files are kept aside). Only
  that person's workspace is affected.
- **Connections:** each person's own Google Workspace and Microsoft 365 sign-in. Company data is built in, so it only
  shows in the steps that say where a number came from.
- **Settings → Demo only → Busy server:** the next message waits in line, as when many people use pi at once.

tests/e2e/simple_mock.e2e.js walks sign-in, an approved change and its undo, a workspace restart, a busy server, a UI
that adapts to who signs in and to the services a backend has, and the pi-web event format of chat traffic.
