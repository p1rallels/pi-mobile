# pi-web

Web UI for the `pi` coding agent, built on the `@earendil-works/pi-coding-agent` SDK.

`pi-web` runs the agent on whatever machine hosts the server. You connect from a trusted browser on a laptop, phone, or tablet to control and view sessions.

- Create, resume, and stream sessions live
- Stream assistant output, reasoning, and tool execution
- Switch model and thinking level mid-session
- Mobile-friendly keybar for Esc / Release / Take over / Enter
- Secure-mode CLI for reproducible startup
- Tailscale + Caddy mTLS for private-network and enrolled-device access
- Federated host list for switching across a few independently secured boxes
- Face ID / Touch ID / WebAuthn freshness checks for remote control actions
- Tripwire that blocks secret access, persistence, destructive commands, repo-external writes and suspicious network patterns before the tool runs, and logs repo-external reads and changes to the agent's own config. File tools are checked at the path they really touch; bash only by string matching (see RUNBOOK.md, "Tripwire alerts")

SDK upstream: https://github.com/earendil-works/pi

Setting up a host from scratch, with the tools pi-web works with and remote access from a phone and a laptop: [INSTALL.md](INSTALL.md), written for your agent to walk you through.

## Quick start: local dev

```bash
bun install
bun run dev -- --port 4317
```

Open `http://localhost:4317`.

Checks:

```bash
bun run typecheck
bun test
bun run test:e2e
```

Tests never see the caller's `PI_*` env, `~/.pi/agent` or `~/.pi-web`: `bun test` preloads tests/support/preload.ts, and every server a test starts (the Playwright web server on port 4318, `PI_WEB_E2E_PORT` to change it) gets a scrubbed env and a throwaway state dir from tests/support/sandbox_env.js. Running them from inside a pi-web session is safe. In a pfs fork, whose run gets its own port block in `$PORT`, e2e defaults to `$PORT` (the mock UI to `$PORT`+1) and `scripts/sandbox` to its own state dir, so forks never share a test server (see [RUNBOOK.md](RUNBOOK.md#tests-and-dev-servers)). tests/e2e/elsewhere_real_pi.e2e.js runs the pinned SDK's `pi`; `PI_WEB_E2E_PI_CLI=<a pi's dist/cli.js>` runs another one, such as the global `pi` subs run on while it's on a different version.

## Pi updates

The Pi SDK is pinned to an exact version (1.5.2: `@earendil-works/pi-coding-agent`, and `@earendil-works/pi-ai` for the tests) so upstream breaking changes only land through deliberate upgrades. Refresh dynamic provider model catalogs between upgrades:

```bash
bun run cli -- update --models
```

Installed copies can use `pi-web update --models`. This updates the shared Pi catalog cache in ~/.pi/agent/models-store.json, matching `pi update --models`. If a provider needs longer than Pi's 15-second default, pass `--timeout <seconds>` (maximum 300). A provider whose login went stale is skipped with a warning (`pi auth login <provider>` fixes it) and the others still refresh; any other error fails the command. A provider with no login at all is skipped without a word.

A refresh only reaches as far as the pin: pi.dev serves each catalog per Pi version, so an older SDK keeps getting an older list, and models released later need an SDK bump. The model picker's Refresh re-reads the cache from disk and never fetches. The global `pi` shares the cache and writes its own version's lists, so keep the two on the same version (see [RUNBOOK.md](RUNBOOK.md#pi-versions-and-shared-config)).

## Secure remote setup

Recommended remote architecture:

```text
trusted browser -> Tailscale -> Caddy with mTLS -> pi-web on 127.0.0.1
```

Initialize secure mode and issue the first device certificate:

```bash
bun run cli -- secure init --domain pi.example.ts.net --listen-host 100.X.X.X --device phone --platform ios
bun run cli -- doctor
bun run cli -- start
```

On an always-on Mac, `bun run cli -- service install` runs pi-web and Caddy as launchd agents instead. See [RUNBOOK.md](RUNBOOK.md).

If you have a trusted server certificate/key, pass `--server-cert` and `--server-key` during init. Otherwise generated Caddy config uses `tls internal`, which requires client devices to trust Caddy's local CA.

Install the generated `.p12` on the target device. Each device should get its own certificate so it can be revoked independently. On iPhone/iPad, accepting the `.p12` transfer is not enough; finish installation in Settings → Profile Downloaded or Settings → General → VPN & Device Management.

For multiple Tailscale hosts, add host links with `pi-web host add <id> <url>` or inspect suggestions with `pi-web host discover`. The sidebar can switch the active host in-page; each host still enforces its own mTLS and WebAuthn policy. See [SECOND_HOST_SETUP.md](SECOND_HOST_SETUP.md) for the guided flow.

Token auth has been removed. `PI_WEB_TOKEN`, `--token`, and `?token=` are intentionally rejected.

## Data locations

| What | Path |
|------|------|
| Secure-mode config | `~/.pi-web/config.json` |
| Device registry | `~/.pi-web/devices.json` |
| Cookie signing key | `~/.pi-web/cookie-key` |
| mTLS material | `~/.pi-web/mtls/` |
| Sessions (JSONL) | `~/.pi/agent/sessions/` |
| Saved repos | `~/.pi/agent/pi-web/repos.json` |
| WebAuthn credentials | `~/.pi/agent/pi-web/faceid-credentials.json` |
| Tripwire alerts/read state | `~/.pi/agent/pi-web/tripwire-state.json` |
| Sessions to re-attach after restart | `~/.pi/agent/pi-web/detached-sessions.json` |

## Session semantics

- **Abort** stops the current run but keeps the session runtime alive. Never deletes JSONL. Any connected device can abort.
- One device controls a session (prompts, settings, release); the others watch. **Take over** works at any time, even mid-run, and if the controlling device disconnects for 10 seconds, control moves to another connected device.
- **Release** stops the session here, the same as `/quit`: refused while pi works (Esc first), then the canvas tile goes back to its launcher, and on the phone the pane empties with the New sheet open. Its JSONL stays, and it resumes from the list. A browser that was only watching sees one line saying it was stopped elsewhere.
- Idle sessions nobody is viewing are disposed after 15 minutes (`PI_WEB_IDLE_SESSION_MINUTES`). Their JSONL is already saved, and an open tab re-attaches them on its own unless the session was released or its file changed elsewhere since. A session its subs still count on is waiting, not idle (below).
- A disposed session also comes back by itself, with no viewer, when msg mail lands in its inbox, so msg in it takes the mail and wakes it: an orchestrator that went idle still hears from its children. Never one that was released or `/quit`, changed elsewhere since, or that another live process runs, and never a sub or a session whose folder is gone (it forgets those). At the session cap it only takes the slot of an idle session nobody watches and that has no mail of its own; otherwise the mail waits.
- **Subs open read-only.** A sub is a session whose msg presence record names a parent: a `pi -p` started from another session's bash (a pfs fork's run), which that parent manages through msg. pi-web never loads one, since msg rewrites a session's record whole when it starts and the parent would lose its child. Every way in shows it read-only, in the follow view with no composer, **Take over** or **Release** and a note saying whose sub it is: the sidebar, the picker, canvas tiles, the lineage line's links and details, a msg sender's link, a direct url (resuming or attaching it answers 409 with `readOnly`). While another `pi` runs it, **Esc** still stops that `pi`; after that it stays read-only. Once it ended, it's its transcript. A session whose folder is gone (pfs removed its fork) opens the same way, sub or not. pi-web forgets either kind for re-attach (`detached-sessions.json`), and msg mail never brings one back.
- **Parents with live subs stay loaded.** msg's `died` for a sub that crashed or hung comes from the parent's own msg, which only runs while pi-web has the parent loaded, and parents end their turn to wait for their subs. So a session is waiting, never idle, while any sub of its counts: a presence record naming it as parent, not ended, with a heartbeat under 5 minutes old (a crashed sub keeps its parent loaded long enough for msg to report it). The idle sweep never disposes a waiting session, and at the session cap other idle sessions go first; with only waiting or busy ones left, a new session is refused as when every slot is busy. After a restart a waiting session comes back by itself with no viewer, so msg in it watches its subs again. `waitingSessions` in `/health` counts them; they're idle, so they never hold a deploy up.
- New sessions can only start from the current working directory or repos you explicitly save in the UI.
- On the canvas, a new tile's folder step lists the saved repos, then folders pi has sessions in that aren't saved yet (*not added*; temp folders are left out, pfs forks show as `repo · fork n-name`). Typing a `/path` or `~/path` browses the host's folders as you type: **Tab** goes into the highlighted folder, **Enter** adds it and opens it, and a name that doesn't exist yet offers **+ create folder** (exactly one new folder, only inside the home folder, no `git init`). Adding or creating a folder needs the same recent Face ID check as other repo changes.
- On the phone, **New** in the sidebar opens the same picker full screen: a folder, then a session in it, **+ new session** or **+ new terminal**. A typed path's folders get a **›** that looks inside them, like Tab.
- **/quit** as the first word of a message stops the session the way quitting pi does (its file stays, so the picker still lists it) and goes back to picking a folder: a canvas tile turns into a launcher in place, the phone opens its menu. While pi works it's refused; **Esc** stops the turn first.
- A tab that loses its event stream (network drop, phone asleep, server restart) reconnects from the last entry it rendered and only receives what it missed, including a message still streaming and tools still running.
- Extension prompts (`ctx.ui.select/confirm/input/editor`) show as dialogs on every connected device; the first answer wins. Extension statuses, text widgets and titles show in the page too.
- **Traffic between sessions** (the msg and relay pi extensions) shows in the stream as it lands, including what pi appends at turn boundaries:
  - a msg message reads as a message from another session: the sender (tap it to open that session, wherever it lives: the phone switches to it, the canvas gives it a tile), `re <id>` for a reply, *finished*, *stopped* or *died* for a child's last word. *stopped* means it went away mid-run or its last run was aborted, so its text is its last words, not a finished report; reports from before msg said so read *finished*. Old sessions also show *you, via <session>* for a message sent with msg's `/msg` or cli, which msg no longer has;
  - relay's notices are one line (`relay · 41% · …`, tap for the full text), and a relay reset is a context reset card (`relay #2 · context reset at 45%` and the note it left, tap for what the fresh context starts from);
  - `msg_send` shows as `→ worker: message` with what came of it (sent, the reply, a child's last word instead with how it ended, no reply), `msg_list` and `relay` compactly, and so do the `msg_wait` calls old sessions hold; other extensions' messages stay a `[type] text` note.
- **Lineage and relay state** share one line in the session header (phone and laptop) and a pill on canvas tiles: `child of lead · 01a152a0`, `3 children: flaky died · worker · scout ended`, `relay · 1 reset · loop`. The parent and children are links when pi-web can open them: a child is a sub, so it opens read-only (followed while another `pi` runs it, its transcript once it ended), the parent like any session. A tap anywhere else on the line lists it all, where each child runs and the loop's goal included. It reads msg's store every 2s while someone looks, so children coming, ending or dying show without a reload. A live child that has spent a minute in one tool call says so: `api bash 3m` on the line, `bash: bun run e2e · 3m` in the list and the hover. That's msg's presence `call`, its minutes counted on the host, so it changes at most once a minute; a parent never shows one. On a narrow phone the children are cut first, and a running call shows only in the list.
- Project `.pi` resources follow `~/.pi/agent/trust.json` like the CLI. Folders without a saved decision follow `pi-web config set project-trust always|ask|never` (`PI_WEB_PROJECT_TRUST`): `always` (default, no prompts), `ask` (CLI-style prompt when a session opens) or `never`.
- The tripwire can be switched off with `pi-web config set tripwire off` (`PI_WEB_TRIPWIRE=off`).
- **Running elsewhere:** sessions another `pi` process is in the middle of (a terminal `pi`, a `pi -p` from a script or `pfs run --bg`) show as *running elsewhere* in the session lists, the active list included.
  - How pi-web tells: pi writes a whole entry when each message ends, so a last message that is a prompt, a tool call or a tool result means mid-turn. Its writer is a `pi` process (as `ps` lists it) working in the session's folder that started before the last write.
  - Opening one follows its file read-only as entries arrive. pi-web won't load a second copy while it runs.
  - **Esc** stops that `pi` (with its process group when it leads one, as pfs runs do); then typing or **Take over** continues the session here, unless it's a sub or its folder is gone (above): those stay read-only. The view also unlocks on its own when the turn closes, when the writer is gone (a killed `pi` writes no closing message, so its turn reads open forever), or after 30 minutes without a write.
  - Sessions that ran in a pfs fork are named `repo · fork n-name`: pfs keeps forks in `~/.pfs/forks/<repo>/<n>` (`$PFS_HOME` or pfs's config can move them, and pi-web resolves that root the way pfs does). A `.main` counts only under that root, and the name comes from `pfs ls --names` (no git in any fork, nothing written) only when the repo it names points back at the folder. A pfs without `--names` gives the number only: pi-web never runs the full listing, which runs git in every fork. Forks from before pfs 0.4, `<repo>/.forks/<n>`, show the number only. git and pfs are found on PATH's absolute entries (plus `~/.cargo/bin` for pfs), and pfs runs with PATH cut to those entries.

Do not open the same session in `pi-web` and the native `pi` CLI simultaneously. Use Release in the web UI before resuming in the CLI. pi-web only notices the CLI mid-turn: a `pi` idle at its prompt can't be told apart from a closed one.

## Terminal tiles

On the canvas, a new tile's session step also offers **+ new terminal**: your login shell on the host serving the page, in that folder, drawn by xterm.js. Move, resize and zoom it like any tile.

- `pbcopy` in a terminal tile copies to your browser's clipboard (OSC 52), so `pbcopy < file` in one tile and **Cmd+V** in another works like it does across terminal windows. It copies when you hit return on a `pbcopy` command you typed or recalled (up arrow, tab, ctrl-r) and the copy arrives within 15 seconds; anything else the terminal sends for the clipboard (a program's output, a remote OSC 52) waits in a small **copy** bar for a click. Nothing in the shell can read the clipboard back; `pbpaste` says so. (zsh only: other shells keep the host's `pbcopy`.)
- **Option+drag** selects text over programs that take the mouse, like vim with `mouse=a`.
- **Terminals lock on their own, apart from the page's 15 minute window.**
  - Opening one asks for Face ID / Touch ID right then: **+ new terminal**, **new shell** in a closed tile, and every terminal the phone opens.
  - They lock again whenever the page goes away: another tab, app or window, the phone's app switcher, a locked screen, a reload, or closing the phone's terminal. The browser can't tell the address bar or devtools from another app, so those count too.
  - That holds while a Face ID / Touch ID prompt is up (keep open, an unlock): the sheet taking focus doesn't count, but going out of sight locks them, and that prompt's check unlocks only the page, not the terminals. The phone shows no cover while a prompt is up.
  - A locked terminal drops its screen and its connection, and the host refuses that browser its shells until it passes a newer check. Listing and closing shells still work.
  - An open terminal is held to what attaching needs: a check from the last 60 minutes (`PI_WEB_FACEID_COMMAND_MINUTES`), newer than the browser's last lock, counting the newest check that browser passed. The host rechecks every 5 seconds and closes it otherwise (`4401 face id check too old`), and the tile locks and asks. With the defaults you never see it: the shell's 15 minute **keep open** comes first, and tapping it is a check.
  - A tile whose device was revoked or expired ends with the host's reason instead of reconnecting.
  - Click a locked tile (or Enter on it) to unlock: one check unlocks every terminal on the page, and the page too. A phone asks by itself when it comes back to an open terminal.
- A shell is killed 15 minutes after the last Face ID check on the host (`PI_WEB_FACEID_FRESH_MINUTES`), even while you're typing in it. Any check pushes that back, unlocking a terminal included, and the tile counts down its last 5 minutes with a **keep open** button (one check). A tile whose shell timed out or was closed elsewhere while it was locked says so once it's unlocked, instead of opening a new shell in its place.
- The red dot closes the shell, asking first when something other than the shell runs in it (vim, ssh). `exit` closes the tile.
- Shells live only in the server's memory and pi-web keeps no record of what goes in or out (the shell still writes its own history file, as in any terminal); a restart or deploy ends them. A reloaded page gets each screen back exactly; after a restart a tile opens a new shell in the same folder.
- **On the phone** a terminal opens full screen: **+ new terminal** in the menu, or the sidebar's **Terminals**, which also lists the host's running shells (the canvas's included) to pick back up. A key bar adds what the iOS keyboard lacks: esc, a sticky ctrl, tab, arrows and paste. **select** shows the screen and scrollback as text to select or copy, ‹ goes back and leaves the shell running, × closes it.
  - iOS lets a page copy only during a tap or a key press, and the rule is the laptop's: `pbcopy` copies when you hit return on a `pbcopy` command you typed or recalled. Anything else (`pbcopy` inside a script, a copy that took over 15 seconds, a program's output) shows a **tap to copy** bar instead.
- In secure mode a terminal never gets the loopback pass other routes have, so processes on the host (an agent's bash, say) can't reach a shell through `127.0.0.1`. The tripwire also treats `~/.pi-web` (cookie key, device registry) as a secret.
- Turn terminal tiles off with `pi-web config set terminals off` (`PI_WEB_TERMINALS=off`).

## Security notes

- Secure mode requires pi-web to bind to localhost behind a trusted local mTLS proxy.
- Direct non-loopback binding is disabled by default. A Tailscale-only testing escape hatch requires `PI_WEB_ALLOW_DIRECT_TAILSCALE=1`.
- First remote WebAuthn enrollment requires secure mode with an enrolled mTLS device certificate, or enrollment from a trusted local browser.
- Non-loopback control actions require recent WebAuthn verification: within 60 minutes for prompts, aborts and take over (`PI_WEB_FACEID_COMMAND_MINUTES`), within 15 minutes for new sessions, repo changes and release (`PI_WEB_FACEID_FRESH_MINUTES`), inside a 4 hour Face ID session (`PI_WEB_FACEID_SESSION_MINUTES`). The page locks again when you come back to it after the shortest of those windows, not on every tab or app switch; on a laptop it waits for Unlock instead of popping the passkey sheet, which would block every Chrome tab. Terminals lock on every switch (see [Terminal tiles](#terminal-tiles)).
- Browser and Face ID sessions are HMAC-signed cookies keyed by `~/.pi-web/cookie-key` and, in secure mode, bound to the device certificate that received them. Restarts keep devices signed in; deleting the key signs every device out.
- Browser responses ship with a strict CSP and related security headers.
- The server enforces request-size, rate, and live-session caps. Tune with `PI_WEB_MAX_RUNNING_SESSIONS`, `PI_WEB_MAX_CLIENTS_PER_SESSION` and `PI_WEB_CLIENT_SESSIONS_PER_MINUTE` (browser session handshakes per requester, default 20) if needed.
- Rate limits key on what a client can't pick: the verified device in secure mode, else the last `X-Forwarded-For` entry (the one the trusted proxy added), else the TCP peer. `Cf-Connecting-Ip` is ignored, and the generated Caddyfile strips it. One requester holds at most 8 pending Face ID challenges; past that it drops its own oldest.
- Logout is per browser and saved: it ends every Face ID check that browser passed and closes its open streams and shells at once, across restarts. Open connections are rechecked every 5 seconds against the device registry and the Face ID session, and closed when either says no.
- A Face ID challenge verifies only for the host, origin, browser and device that asked for it; enrollment is first use, checked again at verify. First use counts per host: a second hostname you add to `PI_WEB_ALLOWED_ORIGINS` can take its first passkey from any enrolled device.
- After first use, a device that can't use the host's passkey (another Apple ID, no sync) adds one of its own only with an approval: it asks from the lock card and shows a 6-digit code, and a device that already unlocks approves it with a Face ID check made for that request, never from the asking device itself. That passkey is bound to the asking device's certificate: it verifies only from that device and is offered only to it, so a copy synced elsewhere is useless. A stolen `.p12` alone can't add one. The first passkey, and every passkey from before, stays unbound and works from any enrolled device. Menu → Passkeys lists them; removing one takes a fresh check, and the last one can't be removed. See [RUNBOOK.md](RUNBOOK.md#a-passkey-per-device).
- Terminal output can't write your clipboard on its own: a copy needs a return on a `pbcopy` you typed or recalled, and what xterm sends back to the shell in answer to output (a cursor position report, say) doesn't count as a key. Reads (OSC 52 `?`) are refused, and output still queued when a terminal locks never reaches the clipboard.
- In `ask` trust mode, re-attaching a session brings back only a "this session only" answer or a denial: a project that had nothing to approve asks once something appears.
- A request whose path has an empty segment (`//api/...`) or whose host ends in a dot (`host.`, which Face ID would take for another site) gets a 400 before any check.
- A request that came through a proxy (any `Forwarded` or `X-Forwarded-*` header) is never a local one: it gets no loopback pass and no first enrollment at a loopback host, even with `Host: localhost`. Local tools that want the loopback pass send no forwarding headers. (The generated Caddy config already refuses a dotted or loopback Host: client_auth turns on Caddy's strict SNI-Host check, 421.) Bun runs with development off, so an uncaught error is a plain 500 for the client, and its cause goes to the server's log as `[pi-web] request failed:`.
- Commands pi-web prints for you to paste (the CLI resume line after Release, `host discover`'s `pi-web host add` lines) single-quote every value with `shellQuote`. Never build one with `JSON.stringify`: double quotes still run `$(...)`, backticks and `$VAR`.

## Credits

Built on top of [pi](https://github.com/badlogic/pi-mono) by [badlogic](https://github.com/badlogic).
