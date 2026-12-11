# Wattpad CLI v0.0.5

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
wattpad /update
```

The interactive menu contains:

1. Buscar novelas.
2. Comentarios y actividad.
3. Notificaciones.
4. Biblioteca.
5. Mis historias.
6. Crear historia.
7. Mi perfil.
8. Configuración.
9. Actualizaciones.
10. Cerrar sesión.

## What each section does

- **Buscar novelas** uses Wattpad's JSON search response with pagination, story details and chapter reading.
- **Comentarios y actividad** shows real public comment counts for published stories and chapters, plus chapter dates and the official chapter link. Comment text is read on Wattpad; the CLI does not download or imitate private messages.
- **Notificaciones** is a browser handoff to `https://www.wattpad.com/notifications`. There is no authorized, verified notification reader in the CLI, so no 404 is shown as an empty list.
- **Biblioteca** reads the username-keyed Wattpad library route. An empty response is reported as an empty library only after a successful JSON response; a failed request is reported as unavailable and the local cache is not substituted.
- **Mis historias** combines `/users/{username}/stories` with local manuscripts, shows real identifiers, dates, chapters and counters, paginates remote publications, and distinguishes published works from local manuscripts.
- **Crear historia** creates a local manuscript. The editor supports autosave, chapter editing, TXT/Markdown/DOCX import, Markdown export, full local backups and previous chapter versions.
- **Mi perfil** displays only fields returned by Wattpad or already validated in the session.
- **Configuración** stores local preferences such as the autosave interval and default language.
- **Actualizaciones** checks GitHub Releases and points to `wattpad /update` for the verified SHA-256 installation flow.

## Platform limits

- Wattpad retired private messages on 6 May 2024. This CLI does not attempt to restore them and is not a DM inbox.
- Wattpad does not provide a verified public API for reading comment text or account notifications from this CLI. Those actions open the official Wattpad page instead.
- The CLI does not publish chapters automatically. "Continuar publicación en Wattpad" opens the official editor and never claims that a local save was published.
- No scraping, access-control bypass or protected-cookie extraction is used.

## Storage and security

Sessions are stored with authenticated encryption under `%USERPROFILE%\.wattpad\auth\` on Windows or `~/.wattpad/auth/` on Unix-like systems. Credentials are never written to logs. Manuscripts, exports and backups live under the same user data directory. Updating replaces only the `app` directory and leaves account data, settings and manuscripts in place.

Browser sign-in opens an isolated visible Chrome, Edge or Brave window. After Wattpad confirms the signed-in account in its first-party page model, the CLI validates the real user ID and username, reads cookies from that temporary browser context, and stores the session encrypted. Wattpad does not currently provide a verified public OAuth callback for this CLI.

## Doctor

`wattpad doctor` checks version, runtime, local storage, authentication, profile, search, pagination, publications, chapters, library, comments, notifications, local manuscripts and updates. Each line uses one of these states:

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
bun run src/index.ts --version
bun run src/index.ts doctor
```

The application uses Bun's runtime APIs and has one production dependency, `playwright-core`, for optional browser-based sign-in. The distribution server on Render serves the installers and release metadata only; application data and Wattpad requests remain on the user's computer.

## Updates and configuration

The installed app checks GitHub Releases for stable updates at startup without blocking navigation. `/update` (or `wattpad /update`) displays the release notes and asks before installation; `wattpad /update --check` checks without installing. Updates verify `SHA256SUMS.txt` and replace only the app directory.

Production configuration is loaded from `%USERPROFILE%\.wattpad\config\.env.production` on Windows (or `~/.wattpad/config/.env.production` on Unix-like systems). The package does not include the development `.env.production`. Application version is fixed by the installed package and cannot be overridden through environment variables.
