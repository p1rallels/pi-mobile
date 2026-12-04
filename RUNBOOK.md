# Runbook

## Local only

```bash
bun install
bun run dev -- --port 4317
```

Open `http://localhost:4317`.

Token auth has been removed. `PI_WEB_TOKEN`, `--token`, and `?token=` are intentionally rejected.

---

## Recommended remote access: Tailscale + Caddy mTLS

Secure-mode target:

```text
browser -> Tailscale -> Caddy requiring client cert -> pi-web on 127.0.0.1
```

Initialize config and issue the first device certificate:

```bash
bun run cli -- secure init --domain your-machine.ts.net --listen-host 100.X.X.X --device iphone --platform ios
```

If you already have a trusted server certificate/key, such as a Tailscale certificate, provide it so phones/tablets do not need to trust Caddy's internal CA. Keep it in `~/.pi-web/tls`, outside any checkout, so `git clean -x` or a deleted worktree can't take the front door down:

```bash
mkdir -m 700 -p ~/.pi-web/tls
tailscale cert --cert-file ~/.pi-web/tls/your-machine.ts.net.crt --key-file ~/.pi-web/tls/your-machine.ts.net.key your-machine.ts.net
bun run cli -- secure init --domain your-machine.ts.net --listen-host 100.X.X.X --server-cert ~/.pi-web/tls/your-machine.ts.net.crt --server-key ~/.pi-web/tls/your-machine.ts.net.key --device iphone --platform ios
```

Tailscale certificates last 90 days. Renew by re-running the same `tailscale cert` command, then restart Caddy (`launchctl kickstart -k gui/$(id -u)/dev.pi-web.caddy` under launchd).

Issue more certificates as needed, one per device:

```bash
bun run cli -- device issue pixel --platform android
bun run cli -- device issue laptop --platform macos
```

Install the generated `.p12` on the target device, then remove temporary transfer copies. The CLI writes the `.p12` password to a private `.p12.pass` file next to the bundle; keep it somewhere safe and do not commit it.

Start secure mode:

```bash
bun run cli -- doctor
bun run cli -- start
```

`pi-web start` runs doctor checks, starts pi-web on `127.0.0.1`, validates/reloads Caddy, and prints the usable URL.

### Keep it running (macOS)

On an always-on host, let launchd own pi-web and Caddy so a crash or reboot brings them back:

```bash
bun run cli -- service print     # review the generated LaunchAgents first
bun run cli -- service install   # refuses while another pi-web answers on the port
bun run cli -- service restart   # restart the server agent (inside pi-web: scripts/deploy-live)
bun run cli -- service status    # launchd state plus /health
bun run cli -- service uninstall
```

The agents live in `~/Library/LaunchAgents/dev.pi-web.server.plist` and `dev.pi-web.caddy.plist`, with logs in `~/.pi-web/logs/`. The server agent runs pi-web from the checkout that ran `install` and captures that shell's `PATH` (minus the `node_modules/.bin` entries `bun run` adds), because launchd starts agents with a bare `PATH` and the agent's bash tool needs your tools. Re-run `install` after moving the repo or changing `PATH`.

On SIGTERM (launchd stop, `kill`, Ctrl+C) pi-web aborts running turns, records every live session in `~/.pi/agent/pi-web/detached-sessions.json` and exits. After the restart, open tabs re-attach those sessions on their own unless the session file changed in the meantime. Records of sessions that open read-only now (subs, and sessions whose folder is gone) are dropped at the start and at every idle sweep: `[pi-web] forgot <id> for re-attach: its folder is gone` (or `it's a sub, which pi-web only shows`).

The idle sweep runs every minute (a quarter of `PI_WEB_IDLE_SESSION_MINUTES` when that's shorter, fractions allowed), the first one right at the start. It reads msg's presence records once (`sessions/` in msg's store: a readdir and the files that changed), then:

- disposes sessions idle that long that nobody watches and no sub counts on: `[pi-web] disposed idle session <id>`. A sub counts on its parent until it ends, or for 5 minutes past its last heartbeat when it crashed or hung, so the parent's msg gets to say it died.
- brings back, with no viewer, detached sessions a sub counts on (after a restart, so msg in them watches their subs again), at most 4 per sweep: `[pi-web] reopened <id> for its subs`. Once per reason it says why one stays down: `not reopening <id> for its subs: its file changed since pi-web disposed it`, `… pid N runs it`, `… it opens read-only`, `no room to reopen <id> for its subs: …` (it tries again next sweep), `could not reopen <id> for its subs: …` (not again this server run).

Sessions pi-web disposed (idle, at the cap, at a restart) also come back by themselves when msg mail lands for them. Every 3 seconds pi-web lists `inbox/<id>/new/` for each of them in msg's store (`$PI_MSG_DIR`, else `$PI_CODING_AGENT_DIR/msg`, else `~/.pi/agent/msg`; startup prints the path), starting with mail that came while it was down, and resumes at most 4 per look with no viewer; msg in the session then takes the mail. pi-web only reads the store. At the cap a reopen only takes the slot of an idle unwatched session without mail of its own, otherwise the mail waits. The log has `[pi-web] reopened <id> for msg mail`, `[pi-web] disposed idle session <id> to make room for msg mail`, and once per newest message why one wasn't reopened: `not reopening … its file changed`, `… pid N runs it`, `no room to reopen …`, `could not reopen …`. The same mail reopens a session once per server run. A sub or a session whose folder is gone never comes back for mail; its record is dropped: `[pi-web] not reopening <id> for msg mail: it's a sub, which pi-web only shows; forgot it for re-attach`.

`GET /health` reports the pi SDK version, uptime, memory, running/busy/viewer counts, `waitingSessions` (idle, kept loaded while a sub of theirs counts; they don't count as busy, so they never hold a deploy up), and the tripwire and project trust modes.

### Toggles

`pi-web config` prints and `pi-web config set <name> <value>` saves these in `~/.pi-web/config.json`; restart to apply. An env var of the same meaning wins over the file.

| Setting | Values | Env |
|---|---|---|
| `tripwire` | `on` (default) blocks critical tool calls and logs the rest, `off` inspects nothing | `PI_WEB_TRIPWIRE` |
| `project-trust` | `always` (default), `ask`, `never` for folders without a `trust.json` decision | `PI_WEB_PROJECT_TRUST` |
| `terminals` | `on` (default) offers terminal tiles on the canvas, `off` turns them off | `PI_WEB_TERMINALS` |

---

## Multi-host federation

For a small set of Tailscale machines, keep each host independently secured and add host links locally:

```bash
pi-web host add local https://local.tailnet.example.ts.net:8443
pi-web host discover
pi-web host discover --add
pi-web host list
```

The sidebar shows configured hosts. Clicking another host switches the active host inside the same page: API calls, session creation, and live SSE streams point at the selected host. There is no central gateway with command-routing access to every box.

Each host should still run its own secure setup and device allowlist. For true in-page switching, each host must allow the UI origin in its trusted origins. The `pi-web start` path includes configured host origins from `~/.pi-web/hosts.json`.

For a guided second-machine walkthrough, see `SECOND_HOST_SETUP.md`.

---

## Device certificate install notes

### iOS / iPadOS

Issue a separate certificate per device:

```bash
pi-web device issue iphone-2 --platform ios
```

Transfer the generated `.p12` via AirDrop, 1Password, or another secure channel. The `.p12.pass` file stays on the Mac unless you need to store it; read it once and type the password manually:

```bash
cat ~/.pi-web/mtls/devices/iphone-2.p12.pass
```

On the iPhone/iPad:

1. accept the AirDrop / transferred `.p12`
2. open Settings
3. tap **Profile Downloaded** near the top
4. if it is not visible, go to Settings → General → VPN & Device Management
5. tap the pi-web certificate/profile
6. tap Install
7. enter the iPhone/iPad passcode
8. enter the password from the `.p12.pass` file
9. finish installation
10. close/reopen Safari and visit the pi-web URL

When Safari says the website requires a certificate, choose/allow the installed pi-web identity if prompted. Safari then uses the installed iOS identity for mTLS.

Delete temporary `.p12` copies from Files/Downloads/AirDrop after install.

### Android

- transfer the generated `.p12` securely
- install it through Settings → Security/Privacy → Encryption & credentials
- choose a user/app/VPN certificate, not a CA certificate
- Chrome should use Android's credential store for client-certificate selection
- delete temporary `.p12` copies after install

### macOS

- import the `.p12` into Keychain Access
- Safari/Chrome can use the installed identity

### Windows

- import the `.p12` into the current user's certificate store
- Edge/Chrome can use the installed identity

### Linux

- import into the browser/NSS certificate store as needed
- browser behavior varies by distro

Avoid embedded in-app browsers for mTLS.

---

## Device management

List devices and expiry status:

```bash
bun run cli -- device list
```

Revoke a lost or retired device:

```bash
bun run cli -- device revoke iphone
```

A revoked or removed device loses its open streams and shells within 5 seconds, with no restart: pi-web rechecks every open connection against the registry and the Face ID session every 5 seconds. A terminal closed that way gets close code 4403 (device no longer allowed); 4401 means it needs a Face ID check.

Each device should have its own certificate. Do not share one `.p12` across phones/laptops.

---

## WebAuthn / Face ID / Touch ID

When accessing from a non-loopback host, the server requires successful WebAuthn authentication before most API routes unlock.

Remote unlock has three windows:

- an unlock session for read access (4 hours, `PI_WEB_FACEID_SESSION_MINUTES`)
- prompts, aborts, settings and take over need a check within the last 60 minutes (`PI_WEB_FACEID_COMMAND_MINUTES`)
- starting sessions, adding repos and releasing need a check within the last 15 minutes (`PI_WEB_FACEID_FRESH_MINUTES`)

- A challenge verifies only for the host, origin, browser and (in secure mode) device that asked for it, and any attempt uses it up. `/api/faceid/challenge` needs the browser session cookie the page gets first from `/api/client`.
- Enrollment is first use per RP, checked again at verify, so a challenge issued before the first enrollment can't add a passkey after it.
- Logout (`POST /api/faceid/logout`) is per browser: every check that browser passed until then stops counting, its open streams and shells close at once, and it holds across restarts. The cutoffs live in `~/.pi-web/faceid-logouts.json`. If the server refuses to start over that file, repair it, or delete it together with `cookie-key`, which signs every browser out. Lowering `PI_WEB_FACEID_SESSION_MINUTES` also cuts sessions that are already open short.

The page locks when it loads, and again when you come back to it (tab, window or app) once the last check is older than the shortest of those windows, 15 minutes by default. Inside that window, switching away and back or reloading doesn't lock it, and other tabs on the same browser count the same check. A locked page swallows keystrokes, so nothing underneath acts until it's unlocked.

- Laptops never start a check by themselves, because Chrome on macOS attaches the passkey sheet to the whole window and blocks every tab until it's answered. Press Unlock (or Enter) when you want in.
- Phones and tablets ask right away, and cover the page while it's in the background so the app switcher doesn't show the session.
- After a cancelled check the page waits for Try again.

If a control action says fresh Face ID / Touch ID is required, the browser prompts again, and a prompt that was refused goes back into the composer.

Terminal tiles have a lock of their own on top of those windows:

- Opening a terminal asks for a check right then.
- The terminals lock whenever the page goes away (another tab, app or window, a locked screen, a reload, closing the phone's terminal). The page tells the host (`POST /api/terminals/lock`), which closes that browser's terminal connections and refuses to open or attach to a shell until the browser passes a newer check. Listing and closing shells don't need one.
- One check unlocks every terminal on the page, and the page too. Laptops wait for a click on a locked tile; phones ask by themselves when they come back to an open terminal.
- A shell ends 15 minutes after the last check on the host (`PI_WEB_FACEID_FRESH_MINUTES`), whatever runs in it; any check, unlocking included, pushes that back. The tile's **keep open** button in the last 5 minutes is one more check.

Browser and Face ID sessions are HMAC-signed cookies keyed by `~/.pi-web/cookie-key`, so restarting pi-web keeps devices signed in. In secure mode each cookie only works with the device certificate it was issued to. Delete the key and restart to sign every device out.

First remote WebAuthn enrollment requires either:

- secure mode with an enrolled mTLS device certificate, or
- enrollment from a trusted local browser

Credentials are stored in `~/.pi/agent/pi-web/faceid-credentials.json`.

### A passkey per device

After first use, a device that can't use the host's passkey (another Apple ID, or a browser that doesn't sync) adds one of its own with an approval from a device that can. A device that already unlocks adds another the same way (one in 1Password next to its Touch ID one, say). It only works in secure mode with the device's certificate: there has to be a device to bind the passkey to.

1. The lock card offers **Add a passkey for this device** (more prominent after a failed unlock), and so does **Menu → Passkeys** on an unlocked page, wherever the host takes requests from the device. It opens a request (`POST /api/faceid/enrollment`) and shows its 6-digit code, then polls it (`GET /api/faceid/enrollment?id=`). Only that browser on that device can read it.
2. Every unlocked page on another device polls `GET /api/faceid/approvals` every 4 seconds while it's in sight, and shows the request in a banner: the device's registry name, its browser and the code. **Approve** runs a Face ID check of its own, made for that request (`/api/faceid/challenge` with `kind: approve`), and an unlocked page alone can't approve. **Deny** needs only the session.
3. Once approved, the new device registers its passkey (`kind: enroll`): by itself when the page has focus, otherwise on **Create passkey**. The browser picks where to save it: 1Password's extension offers itself when it's on, otherwise the browser's own sheet. That registration counts as a check and unlocks a locked page, so it takes one prompt, not two.

The rules:

- A request lasts 5 minutes and is single-use. Each device has one at a time (a new one replaces the old), and opens at most 5 an hour. At most 32 are open across all devices. They live in memory, so a restart drops them.
- The page has one request, which the lock card and the Passkeys sheet both show. If the page locks while it's open, the card takes it over. While it's open no other check runs: prompts say to finish adding the passkey first.
- **Cancel**, or closing the Passkeys sheet, stops the wait. The host has no cancel, so the request stays in the approver's banner until it runs out or the next one replaces it. Closing the sheet during registration can't stop the browser's sheet: a passkey registered anyway counts, and one that fails ends the request.
- A device may hold several passkeys of its own: registering adds one and keeps the rest.
- A device never approves its own request, and approving needs a passkey the approver may use. An approval gives the approver no new session.
- The passkey it adds is bound to the requesting device's certificate fingerprint. It verifies only from that device, and an unlock challenge lists only the unbound passkeys and the asking device's own. A device left with none it may use gets `faceid_no_passkey_for_device`, and its card offers to add one.
- First use doesn't change: the RP's first passkey still takes `canRegisterFaceId`, and an approved enrollment is a separate path, never a first use per device.
- **Menu → Passkeys** (the key button in the canvas HUD, or Security → Passkeys in the phone menu) lists the host's passkeys: a short id, the device it's bound to or "any device", who approved it, when it was added and last used. Removing one (`POST /api/faceid/passkeys/remove`) needs a check within the 15-minute window, and the last one can't be removed.
- A device that's revoked, or whose name gets a new cert (`device issue` again), loses its bound passkey: the door refuses the old cert at once, and the entry is dropped the next time the list is read or a passkey is removed. Renewing a device's cert means approving its passkey again. The drop never empties an RP, since an empty RP would be open to first use again.

The store stays at version 2. A bound passkey adds three optional fields, `device` (the fingerprint), `deviceName` and `approvedBy` (`requestId`, `device`, `deviceName`, `credentialId`, `at`). Older entries have none of them and stay unbound. **Rolling back** to a build from before this feature ignores the fields, so bound passkeys become unbound: they work from any device with a valid certificate until you deploy forward again.

Recovering:

- **A device can't unlock:** add a passkey for it, approved from a device that still unlocks.
- **No device can unlock** (every passkey is lost, or the only ones left are bound to revoked devices): the host itself skips the check at `http://localhost:4317`. Move `~/.pi/agent/pi-web/faceid-credentials.json` aside. The next device with a valid certificate enrolls the first passkey again, so open the page from your own device right away. No restart is needed, since the store is read on every check.

---

## Direct Tailscale binding

Direct binding to a Tailscale IP is an insecure escape hatch for private testing and requires explicit opt-in:

```bash
PI_WEB_ALLOW_DIRECT_TAILSCALE=1 bun run dev -- --host 100.X.X.X --port 4317
```

This is not the recommended secure-mode architecture because pi-web is directly reachable on the tailnet. Prefer Caddy mTLS in front of localhost-bound pi-web.

If you use a hostname that differs from the bind host, configure the trusted public origin:

```bash
PI_WEB_ALLOW_DIRECT_TAILSCALE=1 PI_WEB_PUBLIC_ORIGIN=https://your-machine.ts.net:4317 bun run dev -- --host 100.X.X.X --port 4317
```

Raw IPs may fail WebAuthn. Prefer a real hostname such as a Tailscale MagicDNS name.

Don't add `PI_WEB_TRUST_PROXY=1` to a direct binding. It tells pi-web that a proxy which sets or appends `X-Forwarded-For` fronts it, so a client connecting directly could pick its own rate-limit key.

---

## Cloudflare / public domains

Do not expose pi-web directly to the public internet.

If you need Cloudflare or a public domain, put a hardened front door in front of localhost-bound pi-web and require mTLS or equivalent device authentication before traffic reaches pi-web. Also ensure the origin cannot be bypassed.

pi-web ignores `Cf-Connecting-Ip`. Behind the trusted proxy it keys rate limits on the last `X-Forwarded-For` entry, so the front door has to set or append that header itself.

For this project, the preferred path is still Tailscale + Caddy mTLS.

---

## Tripwire alerts

Tripwires run in the server-side session runtime, not in the browser attachment. Turn them off with `pi-web config set tripwire off`. Long-running sessions keep executing while the phone disconnects, and tripwire alerts continue accumulating in `~/.pi/agent/pi-web/tripwire-state.json`.

Current behavior:

- repo-external reads/searches and runaway patterns log persistent alerts
- repo-external writes/edits through the file tools, host secret access, persistence attempts, destructive bash patterns, and suspicious upload or download-and-exec commands trigger a persistent critical alert and request an abort
- file tools are checked at the path they will really touch, the way pi's tools resolve it: a leading `@`, `file://` URLs, `~`, symlinks (a write through a symlink that leaves the repo is a repo escape) and case on macOS
- allowed roots are the session's folder, the saved repos and the agent dir. the server's own checkout isn't one: a session in another repo writing into the live worktree is a repo escape
- the agent dir stays open to the agent except pi-web's own state in it (`<agent dir>/pi-web/`: the Face ID credentials, the tripwire state, saved repos) and `<agent dir>/auth.json`, which count as secrets
- changing what the next session runs or reads into its prompt is logged, not blocked, as `persistence`: `models.json` (an `!` API key runs a command), `settings.json`, `mcp.json`, `trust.json`, `AGENTS.md` / `CLAUDE.md` / `SYSTEM.md` / `APPEND_SYSTEM.md`, and `extensions/`, `skills/`, `prompts/`, `npm/`, `git/`, `bin/`. file tools that read them stay quiet; a bash command that names one logs too, except `skills/` and `prompts/` (skills run their scripts by path)
- custom and MCP tools are checked on `path`, `from`, `to`, `oldPath`, `newPath`, `targetPath`, `file_path`, `filePath`, `old_path`, `new_path`, `target_path`, `source`, `destination` and `paths`; a path under any other name goes unchecked
- the bash check is string matching only, so it's a tripwire, not a wall: it can't follow symlinks, variables, scripts or `eval`, and it doesn't check where bash writes (no repo-escape check for bash at all). enforcing it would mean running agent commands in a sandbox (macOS `sandbox-exec`), which pi-web doesn't do
- reconnecting browsers fetch unread alerts immediately after reattaching to a session

---

## Runtime caps

Tune live-session limits with environment variables:

```bash
PI_WEB_MAX_RUNNING_SESSIONS=24
PI_WEB_MAX_CLIENTS_PER_SESSION=8
PI_WEB_IDLE_SESSION_MINUTES=15     # fractions allowed: 0.05 sweeps a test server every 750ms
```

At the cap a new session takes the slot of the least recently active idle session nobody watches, never one a sub counts on; with none, it's refused (`too_many_active_sessions`).

## Pi versions and shared config

pi-web runs the Pi SDK it pins (`piVersion` in `/health`). The `pi` on `PATH`, which subs run on, updates by itself (`pi update`). Both read `~/.pi/agent`, so keep them on the same version, and know what they share while they aren't:

- **`models-store.json`**, the catalog cache. pi-web only reads it; `pi-web update --models` and the global `pi` write it. pi.dev serves catalogs per Pi version, so each writer stores its own version's lists. For anthropic, openai and openai-codex a stored list counts only when it's newer than the reader's built-in one. For openrouter the stored list replaces the built-in one, so the last writer decides what the picker shows. A terminal or RPC `pi` refreshes at start (openrouter every time, the others when last checked over 4 hours ago); `pi -p` never does.
- **`models.json`**. One schema error anywhere (a string where a boolean goes) and Pi drops the whole file with a warning: every custom provider and hand-added model is gone until it's fixed. Check an edit on a copy first: `t=$(mktemp -d); cp models.json.new $t/models.json; PI_OFFLINE=1 PI_CODING_AGENT_DIR=$t pi --list-models; rm -rf $t` must not print `errors loading models.json`. Unknown `compat` keys are fine, so a key a newer Pi reads doesn't break an older one. A session that's already loaded keeps the model it resolved: an edit reaches it when its model is set again or the server restarts.
- **Session files**. Pi 1.2 and 1.5 read each other's: same session version, 1.5 only adds optional fields.

Since Pi 1.5.1, Anthropic sessions use message threads (a request sends only the new messages and the server continues the conversation) unless `providers.anthropic.compat.supportsMessageThreads` is `false` in `models.json`. A provider-level `compat` reaches the built-in models too.

Pi 1.5.1 also keeps prompt caches warm between runs by default: `cacheWarming` in `~/.pi/agent/settings.json` is `"idle"` unless set (`"streaming"` warms only during a run, as before 1.5.1; `"off"` never). With `"idle"`, each loaded session on a model with a prompt cache (Anthropic) whose prompt is big enough to pay for it (about 96k tokens on claude-opus-5-5, 39k on claude-fable-5-2) sends a real request replaying its prompt every 4.5 minutes, up to 6 times in the 30 minutes after its last request. Each warm counts against the login's usage limits and is appended to the session file as a `usage` entry.

- A warm isn't activity: it doesn't keep an unwatched session loaded or move it in the list, and the session never shows as busy, so it never holds a deploy up. The footer's tokens and cost do move.
- It does write to an idle session's file. A session continued in a terminal `pi` while pi-web still holds it can get a warm entry after the terminal's last write, and the next resume then puts the terminal's later messages on a side branch.

On SIGTERM pi-web also waits, within its 5-second limit, for an OAuth token refresh under way to be saved: the old refresh token is already spent by then, and exiting first would lose the login.

---

## Working on pi-web from pi-web

The server serves `public/` straight from its checkout, so the live server runs from a separate git worktree and you edit the main checkout. Half-finished UI work then never reaches your phone, and testing never restarts the server you are talking through.

```bash
git worktree add --detach ../pi-web-live main              # once
(cd ../pi-web-live && bun install)                          # once; deploys reinstall when bun.lock changes
(cd ../pi-web-live && bun run cli -- service install)       # once: launchd runs the worktree
```

Run `service install` only from the worktree; from the main checkout it would point launchd at your work in progress. Without launchd, run the worktree in tmux instead (`tmux new-session -d -s piweb -c ../pi-web-live 'bun run cli -- start; exec zsh'`) and restart with Ctrl+C in that pane.

### Deploying

Run `scripts/deploy-live [commit]` from the main checkout. The commit defaults to `HEAD` and can come from any branch, since the worktree runs a detached commit. A restart aborts running turns, including the one that asked for it, so the script queues itself in tmux and returns right away. The queued run waits until no session is mid-turn, then:

1. checks the commit out in `../pi-web-live`
2. runs `bun install --frozen-lockfile` there if `package.json` or `bun.lock` changed
3. restarts the service and waits for a new server process to answer `/health`
4. if none does within 90 seconds, puts back the commit that was live and restarts that

- A session still mid-turn after 10 minutes gets cut off; `PI_WEB_DEPLOY_MAX_WAIT=0` waits as long as it takes.
- The log is `/tmp/pi-web-deploy.log`, and `--dry-run` shows what a deploy would do.
- Deploying the commit that is already live just restarts it, so this is also the safe way to restart.
- What's live: `git -C ../pi-web-live log -1 --oneline` and `curl -s 127.0.0.1:4317/health`.
- After a restart, the sessions that were running come back on their own. A session nobody ever sent a message to is gone, and its tile or page starts fresh in the same folder. Parents whose subs still count come back right away with nobody watching (`[pi-web] reopened <id> for its subs` in the log), so their msg reports a sub that dies meanwhile.
- A restart ends every terminal tile's shell (and whatever runs in it, ssh included); `terminals` in `/health` counts them. Their tiles open new shells in the same folders.
- Open pages keep the old frontend until you reload them. A reload doesn't touch running sessions, which run on the host, but it drops unsent composer text.
- Without launchd, check the commit out in the worktree yourself, or give the script a restart command in `PI_WEB_DEPLOY_RESTART`.

### Tests and dev servers

Shells inside a pi-web session inherit the live server's `PI_WEB_*` settings. Run anything that starts a server, a test suite, Playwright or the mock UI through `scripts/sandbox`. It starts the command with a scrubbed environment and throwaway `PI_CODING_AGENT_DIR` and `PI_WEB_HOME` directories, so nothing reads or writes `~/.pi/agent` or `~/.pi-web`.

```bash
scripts/sandbox bun run typecheck
scripts/sandbox bun test                  # one file: scripts/sandbox bun test tests/x.test.ts
scripts/sandbox bun run test:e2e          # one test: scripts/sandbox bunx playwright test tests/e2e/x.e2e.js --project=chromium -g "name"
scripts/sandbox bun run mock              # the fake-data UI shell on :8787
```

Dev ports are 4318 (e2e), 4321 (e2e's mock UI), 4319 (a manual sandbox server), 8787 (mock UI), and anything from 4320 up. 4317, 8443 and 2019 belong to the live server and Caddy.

Playwright reuses whatever server answers on its port, another checkout's too. So in a pfs fork, whose run gets its own block of 10 ports in `$PORT` (anything but 4317, 4318, 4321, 8443 and 2019), the same commands default to that block: the state dir is `$TMPDIR/pi-web-sandbox-$PORT`, e2e runs on `$PORT` and its mock UI on `$PORT`+1. Put a manual sandbox server on `$PORT`+2 or above. `PI_WEB_SANDBOX_DIR`, `PI_WEB_E2E_PORT` and `PI_WEB_E2E_MOCK_PORT` still win when set. The main checkout (no `$PORT`) keeps the ports above.

### Rules for agents working inside pi-web

You are most likely talking to the user through the live server, so a restart ends your own turn and every other session's.

- Deploy only when the user asks for it. Then, with the checks passing and everything committed, run `scripts/deploy-live` as the last tool call of your turn, and reply. The deploy goes out once your turn is over. Tell the user three things: whether another session is mid-turn (`busySessions` in `/health` counts yours too), that open tabs need a reload once it's live (copy unsent drafts first), and where the log is.
- The live worktree changes only through `scripts/deploy-live`. Never edit, build, `bun install` or run git in it by hand, and never run `launchctl` or `pi-web service|start|secure|config|device|host` yourself. Leave `~/.pi-web`, `~/Library/LaunchAgents` and the Caddyfile alone.
- Never kill processes by name (`pkill`, `killall`, `kill $(pgrep bun)`): the live server is a bun process. Only kill pids you started, or tmux sessions on your own socket.
- Run tests and servers only through `scripts/sandbox`, and never bind or kill anything on 4317, 8443 or 2019.
- Don't read or print `~/.pi/agent/auth.json`, and don't edit pi's own settings (`~/.pi/agent/settings.json`, `models.json`, `trust.json`, anything in `~/.pi/agent/pi-web/`).

---

## Troubleshooting

Run:

```bash
bun run cli -- doctor
```

Doctor checks config presence, Caddy, mTLS files, Tailscale, key permissions, tracked secret-looking files, active device registrations, and expired/soon-expiring device certificates.

A plain "Internal server error" (500) means a request threw. The cause is in the server's log in `~/.pi-web/logs/`, on a line starting `[pi-web] request failed:`. A "Bad request" (400) for a path with `//` in it is on purpose: the app never builds one.
