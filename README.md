# Wattpad CLI v0.0.8

Terminal app for Wattpad search, account sign-in, library and publication views, public activity counts, and local story and chapter manuscripts.

## Install on Windows

Requires Bun `1.2.0` or newer. If Bun is missing, the installer asks before running Bun's official installer.

```powershell
irm https://wattpad-cli.onrender.com/cli/install.ps1 | iex
```

The installer downloads the ZIP matching the current release tag, checks it against the release SHA-256 manifest, installs production dependencies into `%USERPROFILE%\.wattpad\app`, and creates `%USERPROFILE%\.wattpad\bin\wattpad.cmd`. It does not download a browser or a second Bun runtime when a compatible Bun is already installed. Open a new terminal after the first install so the updated user PATH is visible.

For Linux or macOS:

```sh
curl -fsSL https://wattpad-cli.onrender.com/cli/install.sh | bash
```

## Run

```powershell
wattpad
wattpad --version
wattpad --help
wattpad doctor
wattpad terminal doctor
wattpad terminal images
wattpad terminal setup
wattpad terminal reset
wattpad /update
```

The interactive dashboard groups navigation into **EXPLORAR** (Buscar novelas, Biblioteca), **CREAR** (Mis historias, Crear historia), **ACTIVIDAD** (Notificaciones, Actualizaciones) and **CUENTA** (Mi perfil, Configuración, Cerrar sesión). The private Wattpad inbox is not shown because Wattpad retired it; the CLI never pretends to read private messages.

The layout adapts to the real terminal size (`40×12` up to `180×50`):

- **Large** (108×30 or more): grouped sidebar, main panel and preview panel.
- **Medium**: sidebar and main panel.
- **Small**: a single compact column with the full navigation and the selected description.

The header always shows the logo, version, signed-in user, connection state and working directory. `↑↓` moves, `←→`/`Tab` changes section, `Enter` opens, `Esc` returns, `?` shows help, `Ctrl+R` refreshes local data, `Ctrl+P` opens the command palette and `Ctrl+C` exits. Scrollable screens keep independent scroll state with keyboard (`↑`/`↓`/`PageUp`/`PageDown`/`Home`/`End`) and mouse wheel support (SGR Mouse Mode; set `WATTPAD_MOUSE=0` to disable). Contextual keys (`V`, `P`, `R`, `O`, `W`) only act where they make sense. Destructive actions ask for confirmation, and the selection is restored after returning from another screen.

## What each section does

- **Buscar novelas** uses Wattpad's JSON search response with pagination, story details and chapter reading. The filter panel distinguishes server-side filters (numeric language ID and mature flag) from local filters applied to the current page (genre, completion status, sort order, tags, minimum reads/votes/chapters and update date), and cancels obsolete requests when starting a new search.
- **Actividad pública** (dentro del detalle de una historia) shows real public comment counts for published stories and chapters, plus chapter dates and the official chapter link. Comment text is read on Wattpad; the CLI does not download or imitate private messages and has no private inbox section.
- **Notificaciones** is a browser handoff to `https://www.wattpad.com/notifications`. There is no authorized, verified notification reader in the CLI, so no 404 is shown as an empty list.
- **Biblioteca** reads the username-keyed Wattpad library route. An empty response is reported as an empty library only after a successful JSON response; a failed request is reported as unavailable and the local cache is not substituted.
- **Mis historias** combines `/users/{username}/stories` with local manuscripts, shows real identifiers, dates, chapters and counters, paginates remote publications, and distinguishes published works from local manuscripts.
- **Crear historia** creates a local manuscript. The editor supports autosave, chapter editing, TXT/Markdown/DOCX import, Markdown export, full local backups and previous chapter versions.
- **Mi perfil** displays only fields returned by Wattpad or already validated in the session.
- **Configuración** organizes local preferences by category (General, Terminal, Imágenes, Actualizaciones y Datos), including autosave, default language, image protocol/quality/cache TTL and automatic update checks.
- **Actualizaciones** displays the installed version, latest stable GitHub Release, up-to-date or available state, real release notes and recent check history, and supports verified SHA-256 installation with backup and rollback via `wattpad /update` or directly from the view.

## Covers and images

Search results, story details, the enlarged preview and the optional author avatar use only the image URLs that Wattpad returns for that story or profile. The CLI never generates placeholder covers, never substitutes another story's cover and never downloads from third-party hosts.

- Downloads happen in the background: navigation keys keep working while a cover loads. The image slot keeps its size, so the layout does not jump.
- Covers and avatars upgrade to the highest real variant available on Wattpad's CDN (e.g., covers `512×800`, avatars `512×512`/`256×256`), and inline chapter images served via `img.wattpad.com/{sha1}/{hex}` are downloaded in their original resolution (up to 1920×1920+), capped at 10 MB and 12 seconds per request.
- Inside the chapter reader, `↑`/`↓`/`PageUp`/`PageDown`/`Home`/`End` and the mouse wheel (SGR Mouse Mode) scroll the chapter text and inline images smoothly, while `←`/`→` switch cleanly between real story parts by ID. Set `WATTPAD_MOUSE=0` to disable mouse tracking.
- Downloaded files are cached under `%USERPROFILE%\.wattpad\cache\images\` on Windows (`~/.wattpad/cache/images/` elsewhere), keyed by URL hash, and reused for 14 days and when the network fails. Images are processed without artificial upscaling using `Bun.Image` (`lanczos3` when available) and cached per protocol, cell geometry and quality setting.
- The terminal protocol is detected automatically from real signals: Kitty, iTerm2/WezTerm, SIXEL (xterm, foot, mlterm and Windows Terminal 1.22+) and a Unicode half-block fallback with true color.
- On Windows Terminal, `wattpad terminal doctor` reads the installed AppX version and sends DA1/XTSMGRAPHICS/Kitty probes to the emulator. If DA1 reports SIXEL (parameter 4) or XTSMGRAPHICS succeeds, SIXEL is enabled; if the terminal denies or stays silent, support is not assumed and Unicode is used.
- When no inline protocol is confirmed, the Unicode fallback is used. Press `O` in the preview to open the downloaded file with the system image viewer.
- In Search, the selected result shows its cover in the left margin and `V` (or `P`) opens the enlarged preview. In Story details, `V` or the "Ver portada ampliada" action does the same.

Override the detection when needed:

```powershell
$env:WATTPAD_IMAGE_PROTOCOL = "sixel"   # auto | sixel | kitty | iterm2 | unicode | off
```

Detection is conservative: SIXEL is never emitted unless the terminal identifies itself or an explicit override is set. On Windows Terminal versions without a reported version, the CLI uses Unicode and `doctor` suggests the override.

## Terminal commands

```powershell
wattpad terminal doctor      # TTY, UTF-8, 24-bit color, protocol, decoders, probe and cache
wattpad terminal images      # image status and guidance
wattpad terminal setup       # choose and persist a protocol
wattpad terminal setup --protocol=sixel
wattpad terminal setup --write-wt-fragment    # optional reversible Windows Terminal profile
wattpad terminal setup --remove-wt-fragment
wattpad terminal reset       # removes only Wattpad CLI terminal preferences
wattpad terminal reset --cache --yes          # also clears the image cache
```

`terminal setup` writes only `%USERPROFILE%\.wattpad\config\terminal.json`. The optional Windows Terminal profile is a JSON fragment under `%LOCALAPPDATA%\Microsoft\Windows Terminal\Fragments\WattpadCLI\`; it never edits `settings.json`, never deletes profiles or color schemes, and can be removed with one command. No administrator rights and no Windows Terminal Preview installation are required. The CLI runs without Windows Terminal and falls back to Unicode with recommendations.

## Platform limits

- Wattpad retired private messages on 6 May 2024. This CLI does not attempt to restore them and is not a DM inbox.
- Wattpad does not provide a verified public API for reading comment text or account notifications from this CLI. Those actions open the official Wattpad page instead.
- The CLI does not publish chapters automatically. "Continuar publicación en Wattpad" opens the official editor and never claims that a local save was published.
- No scraping, access-control bypass or protected-cookie extraction is used.

## Storage and security

Sessions are stored with authenticated encryption under `%USERPROFILE%\.wattpad\auth\` on Windows or `~/.wattpad/auth/` on Unix-like systems. Credentials are never written to logs. Manuscripts, exports and backups live under the same user data directory. Updating replaces only the `app` directory and leaves account data, settings and manuscripts in place.

Browser sign-in opens an isolated visible Chrome, Edge or Brave window. After Wattpad confirms the signed-in account in its first-party page model, the CLI validates the real user ID and username, reads cookies from that temporary browser context, and stores the session encrypted. Wattpad does not currently provide a verified public OAuth callback for this CLI.

## Doctor

`wattpad doctor` checks version, runtime, terminal identity, TTY, UTF-8, 24-bit color, Windows Terminal version, the SIXEL probe, local storage, authentication, profile, search, pagination, publications, chapters, library, comments, notifications, local manuscripts, image support, the image cache and updates. Each line uses one of these states:

- `OK`: the check succeeded with real data.
- `PARTIAL`: the service responded but some data was not exposed.
- `UNAVAILABLE`: the service or request failed.
- `UNSUPPORTED`: no compatible authorized integration exists.
- `NOT_CHECKED`: the check requires a session or prior data that is not available.

Unsupported checks do not call retired routes and do not fabricate empty results.

## Development

```sh
bun install --frozen-lockfile
bun x tsc --noEmit
bun test
bun run build:release
bun run src/index.ts --version
bun run src/index.ts doctor
```

Internal maintainer workflows and build-flavor details are documented in `DEVELOPMENT.md`.

The application uses Bun's runtime APIs and has one production dependency, `playwright-core`, for optional browser-based sign-in. The distribution server on Render serves the installers and release metadata only; application data and Wattpad requests remain on the user's computer.

## Updates and configuration

The installed app checks GitHub Releases for stable updates at startup without blocking navigation. `/update` (or `wattpad /update`) displays the release notes and asks before installation; `wattpad /update --check` checks without installing. Updates verify `SHA256SUMS.txt` and replace only the app directory.

Production configuration is loaded from `%USERPROFILE%\.wattpad\config\.env.production` on Windows (or `~/.wattpad/config/.env.production` on Unix-like systems). No `.env*` files are tracked in Git or included in release packages. Public distributions are locked to the `release` build flavor; internal maintainer workflows are isolated in `developer` builds (see `DEVELOPMENT.md`). Application version is fixed by the installed package and cannot be overridden through environment variables.
