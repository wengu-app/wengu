# @wengu/desktop

Wengu (温故) as a desktop app: the finished web app (`apps/web`) in an Electron shell. The shell adds a native window
and menu, file associations for `.apkg`/`.colpkg`, and a much tighter sandbox for the untrusted code that Anki deck
templates contain. Everything the app does is still the web app; the shell has no features of its own.

Status: Linux (AppImage, deb) is built and run-tested. macOS (separate Apple silicon and Intel dmg + zip) and Windows (NSIS)
build in GitHub Actions. The workflow checks both macOS signatures and launches the app on the runner architecture.

## Commands

Run from `apps/desktop` (or with `corepack pnpm --filter @wengu/desktop run <script>` from the repo root). First:
`corepack pnpm install --filter @wengu/desktop...` (installs the web app and its packages too).

| Command | What it does |
|---|---|
| `corepack pnpm dev` | Bundles the shell and runs it against `apps/web/dist` (builds the web app first if missing). Arguments after `--` go to Electron, e.g. a path to an `.apkg`. |
| `corepack pnpm dev:vite` | Starts the web app's Vite dev server (port `VITE_PORT`, default 5173) and points the shell at it. Hot reload; no response-header CSP. |
| `corepack pnpm build` | Builds the web app and bundles the shell (`out/main.cjs`, `out/preload.cjs`). |
| `corepack pnpm pack` | Build, then an unpacked app in `dist/<platform>-unpacked/` (quick to try). |
| `corepack pnpm dist:linux` | Build, then `dist/Wengu-<version>-x86_64.AppImage` and `dist/wengu_<version>_amd64.deb`. |
| `corepack pnpm dist:mac` | Build, then a `dmg` and `zip` each for Apple silicon (arm64) and Intel (x64) (on macOS only). |
| `corepack pnpm dist:win` | Build, then an NSIS installer (on Windows, or Linux with wine; untested). |
| `corepack pnpm test` | End-to-end tests against the dev shell, optionally on a remote Linux host. |
| `WENGU_APP_EXECUTABLE=… corepack pnpm test:packaged` | The same tests against a packaged binary (AppImage, or `opt/Wengu/wengu` from the deb). |
| `corepack pnpm icons` | Regenerates `resources/` icons (`icon.icns`, `icon.ico`, `icon.png`, `icons/*.png`) from the [Icon Composer Default export](../../design/Wengu-W/README.md). |

Packaging goes through `scripts/package.mjs`, which always passes `--publish never` and, where pnpm only exists via
corepack, puts a `pnpm` shim on PATH for electron-builder. Build output (`out/`, `dist/`) is git-ignored.

On Linux hosts that forbid unprivileged user namespaces (Ubuntu 23.10+), Chromium's sandbox needs an AppArmor
profile. The `.deb` installs one (electron-builder's postinst). The AppImage and the dev shell do not have one: there
they abort with "No usable sandbox" unless started with `--no-sandbox` (`corepack pnpm dev -- --no-sandbox`). The app
never turns the sandbox off by itself. The tests take `WENGU_TEST_NO_SANDBOX=1` for such hosts. AppImages also need
`libfuse2`; without it run them with `--appimage-extract-and-run`.

Useful environment variables: `WENGU_USER_DATA_DIR` (profile location), `WENGU_DOWNLOAD_DIR` (save exports there
without a dialog), `WENGU_DEVTOOLS=1` (DevTools in a packaged build), `WENGU_DEBUG=1`, `WENGU_TIMING=1`.

### Remote desktop tests

Set `git config --local wengu.desktopTestHost <ssh-alias>` in a checkout with access to a configured runner.
Run `corepack pnpm test` here as usual, or append a Playwright filter such as `tests/menu.spec.ts`.
SSH or test failures return a nonzero exit code. The runner never opens a window on the client.
Direct Playwright commands and `test:packaged` still run locally.

The runner fetches the commit identified by the client's `origin/main` and applies a binary Git diff of tracked
desktop, web, runtime, core, Anki, visual card examples and workspace configuration files. Use `git add -N <file>`
for new sources. To test the latest GitHub main without sending any local changes, run `corepack pnpm test --remote-main`.

The server entry point is [scripts/test-linux.sh](scripts/test-linux.sh). Install it as a root-owned executable
at `/usr/local/bin/wengu-desktop-test` on Ubuntu 24.04 with systemd, Xvfb, xauth, D-Bus, Electron libraries and Go 1.25.
It expects a dedicated `wengu-test` user with Node 24 and Corepack in `/var/lib/wengu-test/node/bin`, and a
**disposable** Wengu clone at `/var/lib/wengu-test/repo`. Every run resets and cleans this clone. The SSH account
must be able to run the entry point with `sudo -n`. Builds run as the test user, and the test phase uses
a private network namespace and X11 display. The last run's output is in `/var/lib/wengu-test/latest.log`.

## How it fits together

- `src/protocol.ts` serves `apps/web/dist` (inside `app.asar` when packaged) at `wengu://app/`, a privileged scheme
  (standard, secure, fetch, streaming, code cache). The page is a secure context with its own origin, so OPFS, Web
  Locks and module workers work as on https. Only files inside the web build are served.
- `src/main.ts` creates the window, menu, single-instance lock and file handling. Files opened from the OS (command
  line, file association, a second launch, macOS `open-file`) and File → Import… (native open dialog) are read by the
  main process and handed to the page.
- `src/preload.ts` exposes shell commands, updates, local agent controls and a scoped sync request to the top-level page. The web app
  subscribes in `apps/web/src/lib/desktop.ts` (and does nothing when it is absent, i.e. in a browser).
- Exports are ordinary browser downloads (`blob:` from the app), saved through a native save dialog.
- `src/frameWatchdog.ts` recovers from deck scripts that never yield (see below).

## Security model

Deck templates are untrusted HTML/JS. The web app runs them in `<iframe sandbox="allow-scripts">` (opaque origin, no
app data) loading `card-frame.html` with a no-network CSP. The shell adds:

- **Renderer**: `contextIsolation`, `sandbox` (also forced for all renderers with `app.enableSandbox()`), no
  `nodeIntegration` (also not in workers or subframes), `webSecurity` on, no insecure content, no experimental or
  Blink features, no `<webview>`, no spellchecker, no navigation on file drop. DevTools only in development.
- **Preload**: one function, only in the top-level frame, only when the page's origin is the app's. IPC handlers check
  that the sender is the main frame of the app window at the app origin.
- **CSP as response headers**: `index.html` gets the app policy, `card-frame.html` the frame policy (both imported
  from `apps/web/src/frame/csp.ts`, the same strings as the build's `<meta>` tags), scripts get a worker policy.
  Plus `Permissions-Policy` restricting device APIs, `nosniff`, `no-referrer`.
- **Navigation and windows**: every navigation (any frame) and redirect away from `wengu://app` is cancelled. Links
  the app page itself follows, and its `window.open`, go to the system browser (http/https/mailto only); a navigation
  started by the card frame is never handed to the OS. No second Electron window can open.
- **Permissions** are denied by default. Starting a recording in the main editor enables a single audio-only
  microphone request for five seconds. Card frames, camera, display capture and other device access stay blocked.
- **Renderer network restrictions**: every http(s)/ws(s)/ftp request is cancelled (`webRequest`); host resolution is disabled
  (`--host-resolver-rules=MAP * ~NOTFOUND`, which also stops DNS prefetch/preconnect); WebRTC is restricted to
  proxied connections (`disable_non_proxied_udp`) and the session proxy is a dead end (`127.0.0.1:9`), so WebRTC
  has no route out. Opt-in sync uses a main-process IPC handler restricted to the top-level app and fixed sync API paths, with HTTPS (or loopback HTTP), no redirects and no cookies. See [self-hosting](../server/README.md).
- **Card frames in their own process**: sandboxed iframes are site-isolated (`IsolateSandboxedIframes`), so a deck
  script that loops forever only blocks its own renderer. The app's watchdog cannot revive such a frame by itself
  (Chromium can send a reload to the same busy process), so the shell kills a card-frame renderer that has not answered
  for 3.5 s (never one that hosts the app page). The page's 5 s watchdog removes and reinserts the iframe to create a
  fresh browsing context, then replays the latest card after the handshake. Missing load/ready messages also time out;
  advancing to another card does not wait for a broken frame. A template that always loops still cannot be displayed,
  but it does not prevent the learner from continuing to a working card.
- **Downloads**: only `blob:` URLs created by the app page.
- **Fuses**: `RunAsNode`, `EnableNodeOptionsEnvironmentVariable`, `EnableNodeCliInspectArguments` and
  `GrantFileProtocolExtraPrivileges` off; `EnableCookieEncryption`, `EnableEmbeddedAsarIntegrityValidation` (macOS,
  Windows) and `OnlyLoadAppFromAsar` on.

`tests/hostile.spec.ts` builds hostile decks (fetch, XHR, images, CSS, fonts, media, WebSocket, EventSource, beacon,
WebTransport, prefetch/preload/preconnect/dns-prefetch, popups, forms, top navigation, nested frames, workers,
permissions, WebRTC with STUN/TURN and with a forged peer, frame navigations, an endless loop) and checks what
reaches local test servers and Chromium's net log.

## Local agents (MCP)

Agents on the same computer (Claude Code, Codex, Cursor, …) can read the collection and add or edit notes through
MCP. It is off by default: Settings → Agents → "Allow local agents". Copy the prompt into a local agent. It reads
[the setup guide](https://wengu.dev/llms.txt), finds the profile's agent.json, registers
the bundled executable and checks connectivity with list_decks. Disabling access removes the descriptor.

- The command is the standalone Go MCP proxy (`wengu-mcp` / `wengu-mcp.exe`, source in `apps/desktop/mcp/`), bundled in
  the app's resources directory (`Contents/Resources/wengu-mcp` on macOS, `resources/wengu-mcp[.exe]` on Linux `.deb`
  and Windows, or synced atomically into `<userData>/wengu-mcp` on Linux AppImage so the path stays valid after the
  AppImage unmounts), plus `--wengu-profile=<dir>` for a non-default profile. It opens no window, loads no Electron/Chromium
  runtime, speaks MCP over stdin/stdout, and answers `tools/list` from the manifest generated out of
  `apps/web/src/agent/tools.ts`.
- Because `wengu-mcp` is a plain CLI executable rather than the Electron bundle executable, macOS does not register it
  with Launch Services as `dev.wengu.app`: Finder/Dock opens reach the desktop app directly, and Squirrel.Mac (`ShipIt`)
  can apply in-place updates without being blocked by running MCP sessions.
- Each tool call goes over a Unix socket in the profile directory (`agent.sock`, mode 0600; a named pipe on Windows,
  `src/agentBridge.ts`) to the running app, which runs it through the page's database client
  (`apps/web/src/agent/run.ts`). The socket exists only while access is on; no TCP port is opened. The app must be
  open; otherwise the agent is told to open it.
- Tools: `list_decks`, `list_note_types`, `search_notes`, `get_note`, `create_deck`, `add_notes`, `update_note`
  (definitions in `apps/web/src/agent/tools.ts`). Nothing can be deleted. `add_notes` adds a batch in one undo step
  and tags every note `agent::<client name>`. Settings lists the agents that have
  connected (from the MCP `clientInfo`), with what they added and edited.
- Pick first (挑卡; Settings → Agents → "Cards from agents", the default): `add_notes` adds the notes with their cards
  suspended in the same undo step and answers `review: "pending"`. A missing deck is still created at once. The
  app remembers the pending notes per device and library (`apps/web/src/lib/agentReview.ts`, not synced), shows a
  count in the top bar and on the home page (with Keep all next to Pick cards), and the picking page
  (`#/agent-review`) shows one card at a time: Keep (→ or Enter) unsuspends it, Discard (← or X) deletes the note,
  Z undoes the last decision, and "Keep all" keeps the rest. "Keep all" in Settings restores the old behaviour: cards go straight into study and the toast offers
  Undo for the batch.
- No media yet: fields are HTML, and images from the web do not load (the card sandbox has no network).
- A `wengu-mcp` process exits when its agent closes stdin or goes away.
- Tested on Linux (`tests/agent.spec.ts`), Go unit tests (`apps/desktop/mcp`), and macOS with a packaged build
  (`tests/agent.spec.ts`, `tests/mac-reopen.spec.ts`, which needs `WENGU_APP_EXECUTABLE`).

## Where the data lives

The collection is in Chromium's Origin Private File System for `wengu://app`, inside the profile directory:

- Linux: `~/.config/Wengu/`
- macOS: `~/Library/Application Support/Wengu/`
- Windows: `%APPDATA%\Wengu\`

The SQLite database and media files are under `File System/` with opaque numbered names (the database file has a
4 KiB header from SQLite's OPFS pool in front of it); settings are in `Local Storage/`. To back up or move a
collection, either export an `.apkg` with progress (File → Export…) and import it on the other machine, or quit the
app and copy the whole profile directory. Uninstalling does not remove the profile.

## Auto-update

Packaged builds check for a new version after launch and every six hours. Help → Check for Updates and Settings → Updates check immediately. When a newer version is available, the top-right Download update button starts the download; the Settings row offers the same button. It displays progress and changes to Restart to update after verification. Failed downloads can be retried from the same button. MCP and development processes do not check for updates.

The source repository’s Actions variable `WENGU_UPDATE_URL` and the local packaging default point to `https://github.com/wengu-app/wengu/releases/latest/download/`. Stage the installers, macOS update ZIPs, blockmaps and all platform manifests as assets of one draft release in `wengu-app/wengu`, then publish it as the latest stable release. Increase the desktop package version for each release. GitHub workflow artifacts alone do not provide a public update feed. Users of builds predating the updater need to install an updater-enabled build once.

## macOS distribution credentials

The macOS CI job imports a Developer ID Application identity from the GitHub Actions repository secrets `MAC_CSC_LINK` (base64-encoded PKCS#12) and `MAC_CSC_KEY_PASSWORD` (export password). It verifies the exact signing authority and team for both architectures before launching the host architecture.

The same job notarizes and staples Wengu.app with an App Store Connect API team key, from the secrets `APPLE_API_KEY_BASE64` (base64-encoded `.p8`), `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`. The key is decoded to a mode-600 file under `$RUNNER_TEMP`, passed as `APPLE_API_KEY` together with `WENGU_NOTARIZE=1`, and deleted when the step ends or fails. Local builds are not notarized (`notarize: false` in `electron-builder.yml`). After packaging, the job opens the arm64 and x64 dmg and zip and requires `xcrun stapler validate` to pass and `spctl --assess --type execute` to report `source=Notarized Developer ID` for the Wengu.app inside each.
