# Wattpad CLI v0.0.4

Terminal app for Wattpad search, account sign-in, library and inbox views, and local story and chapter manuscripts.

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
```

The interactive app includes Wattpad login and registration through a browser already installed on the computer, story search, inbox, library, local manuscript creation and chapter editing. Browser automation is loaded only when browser authentication is selected. Playwright Core does not download a browser.

Browser sign-in opens an isolated visible Chrome, Edge or Brave window. After Wattpad confirms the signed-in account in its first-party page model, the CLI validates the real user ID and username, reads cookies from that temporary browser context, and stores the session encrypted. Wattpad does not currently provide a verified public OAuth callback for this CLI. The public profile API may not return all fields; in that case, the CLI keeps only the real account fields exposed by Wattpad's authenticated page. The page model is an internal web interface and may change when Wattpad updates its site. Manual session-token login remains unavailable because Wattpad has no verified public endpoint for validating arbitrary pasted tokens.

On later launches, saved session data is retained if Wattpad cannot confirm it. The CLI labels the connection as offline/unverified instead of claiming it is connected. Local manuscripts remain available.

Manuscripts and account data are stored under `%USERPROFILE%\.wattpad\` on Windows or `~/.wattpad/` on Unix-like systems. Updating replaces only the `app` directory and leaves account data, settings and manuscripts in place.

## Development

```sh
bun install --frozen-lockfile
bun x tsc --noEmit
bun run src/index.ts --version
bun run src/index.ts --help
```

The application uses Bun's runtime APIs and has one production dependency, `playwright-core`, for optional browser-based sign-in. The distribution server on Render serves the installers and release metadata only; application data and Wattpad requests remain on the user's computer.

## Updates and configuration

The installed app checks GitHub Releases for stable updates at startup without blocking navigation. `/update` (or `wattpad /update`) displays the release notes and asks before installation; `wattpad /update --check` checks without installing. Updates verify `SHA256SUMS.txt` and replace only the app directory.

Production configuration is loaded from `%USERPROFILE%\.wattpad\config\.env.production` on Windows (or `~/.wattpad/config/.env.production` on Unix-like systems). The package does not include the development `.env.production`. Application version is fixed by the installed package and cannot be overridden through environment variables.
