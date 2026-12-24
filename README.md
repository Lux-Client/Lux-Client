<div align="center">

  <img src="resources/icon.png" alt="Lux Logo" width="128" />

  <h1><strong>Lux Launcher</strong></h1>

  <p>
    <em>
      A free, modern Minecraft launcher for Windows and Linux.<br />
      Instances, mods, servers, skins, friends and the Lux Client mod, all in one place.
    </em>
  </p>

  <p>
    <a href="https://github.com/Lux-Client/Lux-Client/releases/latest"><img src="https://img.shields.io/github/v/release/Lux-Client/Lux-Client?label=Release&color=e66a00" alt="Latest release" /></a>
    <a href="https://github.com/Lux-Client/Lux-Client/releases"><img src="https://img.shields.io/github/downloads/Lux-Client/Lux-Client/total?label=Downloads&color=e66a00" alt="Downloads" /></a>
    <a href="LICENSE.md"><img src="https://img.shields.io/badge/License-PolyForm%20Shield%201.0.0-555" alt="License" /></a>
  </p>

  <p>
    <a href="https://lux.pluginhub.de"><b>Website & download</b></a>
    ·
    <a href="https://lux.pluginhub.de/docs/launcher">Docs</a>
    ·
    <a href="https://lux.pluginhub.de/client">Lux Client mod</a>
    ·
    <a href="https://lux.pluginhub.de/changelog">Changelog</a>
  </p>

</div>

---

## Lux Launcher or Lux Client?

- **Lux Launcher** is the desktop app in this repository.
- **Lux Client** is our Fabric mod for Minecraft. You play it through the launcher's **Client** tab,
  or you install the jar yourself in any other launcher. The jars are in
  [Lux-Mod-Releases](https://github.com/Lux-Client/Lux-Mod-Releases/releases).

---

## Screenshots

<div align="center">
  <img src="resources/screenshots/launcher-home.png" alt="Home page with the last played instance, friends and recent worlds" width="49%" />
  <img src="resources/screenshots/launcher-client.png" alt="Client tab with one card per Minecraft version" width="49%" />
  <img src="resources/screenshots/launcher-search.png" alt="Searching mods from Modrinth and CurseForge" width="49%" />
  <img src="resources/screenshots/launcher-appearance.png" alt="Theme editor with live preview" width="49%" />
</div>

---

## Features

### Play
- **All common loaders:** Vanilla, Fabric, Forge, NeoForge and Quilt, each instance separate from the others
- **Continue playing:** jump straight back into your last world or server from the home page
- **Client tab:** a ready-made Lux Client instance for every supported Minecraft version, with performance mods included and the mod kept up to date
- **Clear crash help:** the crash dialog names the cause and offers a matching fix, such as turning off the mod at fault, more memory or the right Java version

### Mods & modpacks
- **Modrinth & CurseForge:** find and install mods, modpacks, resource packs and shaders inside the launcher
- **Modpack codes:** share a whole instance with a friend through one short code, including your own mod files
- **Other launchers:** instances from the Modrinth App and CurseForge show up in your library

### Friends
- **Friends list:** see who is online and which server they play on, and join them
- **Chat:** messages, pictures and voice messages with emoji reactions and replies, shared with the Lux Client mod in the game

### Lux Cloud
- **Sync between PCs:** take an instance with its mods and settings to another computer (needs a free Lux account)

### Servers
- **Run your own server:** create, start and stop Paper, Purpur, Fabric and other servers
- **Live console:** output, players, statistics, files and settings in one place

### Skins & looks
- **Skins and capes:** 3D preview, skin library and a skin editor
- **Themes:** your own colors, fonts and backgrounds, or a theme from the marketplace
- **Extensions:** add new tabs and functions made by the community
- **15 languages**

---

## Install

| Platform | How |
|---|---|
| **Windows** (x64) | [Download the installer](https://github.com/Lux-Client/Lux-Client/releases/latest/download/Lux-setup.exe) |
| **Linux** | [AppImage](https://github.com/Lux-Client/Lux-Client/releases/latest/download/Lux-setup.AppImage), [DEB](https://github.com/Lux-Client/Lux-Client/releases/latest/download/Lux-setup.deb) or [RPM](https://github.com/Lux-Client/Lux-Client/releases/latest/download/Lux-setup.rpm) |
| **macOS** | Currently not supported |

Or from a terminal:

```bash
# Linux
curl -sSL https://lux.pluginhub.de/install.sh | bash
```

```powershell
# Windows (PowerShell)
iwr https://lux.pluginhub.de/install.ps1 | iex
```

The launcher updates itself. You need a Minecraft: Java Edition account to play on online servers.

---

## For developers

This repository contains the **frontend** of the launcher (React, `src/`). The Electron main process
and backend live in a private repository that is included as a Git submodule under `backend/`.

You can work on the UI without access to the backend. You need [Node.js](https://nodejs.org/) 22 or newer:

```bash
git clone https://github.com/Lux-Client/Lux-Client.git
cd Lux-Client
npm install
npm run build
```

Team members with backend access clone with `--recurse-submodules` and start the whole app with `npm run dev`.

| Command | Description | Needs `backend/` |
|---|---|---|
| `npm run build` | Build the frontend | no |
| `npm run lint` | Lint all source files | no |
| `npm run typecheck` | Run TypeScript type checking | no |
| `npm run dev` | Start the app with hot reload | yes |
| `npm run dist` | Build the Windows installer | yes |

```
src/                   React frontend (talks to the backend only via window.electronAPI)
  pages/               One file per page (Home, Client, Skins, Settings, ...)
  components/          Reusable UI components
  context/             React context providers
  locales/             15 translation files
  lib/, utils/         Helpers
resources/             Icons and screenshots
backend/               Private submodule: Electron main process
```

Built with Electron, React, TypeScript, Vite, Tailwind CSS, Radix UI and Framer Motion. The full list is
in [TECHSTACK.md](TECHSTACK.md), the design rules are in [STYLEGUIDE.md](STYLEGUIDE.md), and
[DeepWiki](https://deepwiki.com/Lux-Client/Lux-Client) has a generated overview of the code.

Pull requests for the frontend and for translations are welcome.

---

## License

[PolyForm Shield License 1.0.0](LICENSE.md) — not an open-source license. See `LICENSE.md` for details.

The license applies only to the source code located directly in this repository. The
private `backend/` submodule and other code used during development and builds is not
covered by it.

---

<p align="center">
  Found a bug or need help?
  <a href="https://github.com/Lux-Client/Lux-Client/issues/new/choose">Open an issue</a>
  ·
  <a href="https://github.com/Lux-Client/Lux-Client/discussions">Start a discussion</a>
</p>

<p align="center">
  <sub>Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.</sub>
</p>
