# Wattpad CLI v0.0.1

Terminal app for Wattpad search, account sign-in, library and inbox views, and local story and chapter manuscripts.

## Install on Windows

Requires Bun `1.2.0` or newer. If Bun is missing, the installer asks before running Bun's official installer.

```powershell
irm https://wattpad-cli.onrender.com/cli/install.ps1 | iex
```

The installer downloads `wattpad-cli-v0.0.1.zip`, checks it against the release SHA-256 manifest, installs production dependencies into `%USERPROFILE%\.wattpad\app`, and creates `%USERPROFILE%\.wattpad\bin\wattpad.cmd`. It does not download a browser or a second Bun runtime when a compatible Bun is already installed. Open a new terminal after the first install so the updated user PATH is visible.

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

Manuscripts and account data are stored under `%USERPROFILE%\.wattpad\` on Windows or `~/.wattpad/` on Unix-like systems. Updating replaces only the `app` directory and leaves account data, settings and manuscripts in place.

## Development

```sh
bun install --frozen-lockfile
bun x tsc --noEmit
bun run src/index.ts --version
bun run src/index.ts --help
```

The application uses Bun's runtime APIs and has one production dependency, `playwright-core`, for optional browser-based sign-in. The distribution server on Render serves the installers and release metadata only; application data and Wattpad requests remain on the user's computer.
