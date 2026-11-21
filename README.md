# ClipWorks

A non-linear video editor for Windows with Media, Photo, Cut, Edit, Graphics, Color, Audio and Deliver pages, AI tools that run on your own computer, and any MCP-capable AI agent as an assistant.

ClipWorks is one of the Works apps (with RoadWorks, VoxWorks, LeafWorks and CapWorks). **BaseWorks** installs and updates them, but ClipWorks also runs on its own: download it, unzip it and start it.

- Changes: [CHANGELOG.md](CHANGELOG.md)
- Licence: MIT ([LICENSE](LICENSE)); the parts it ships or downloads keep their own licences (see Licences below)

## Install

Download **ClipWorks.zip** from the [latest release](https://github.com/TheRealCongo/ClipWorks/releases/latest), unzip it, and run `ClipWorks\ClipWorks.exe`, or install it with BaseWorks. `ClipWorks.zip.sha256` beside it holds the zip's SHA-256 (`Get-FileHash ClipWorks.zip` in PowerShell shows the same value). The build isn't code-signed, so Windows SmartScreen may say "Windows protected your PC": choose **More info**, then **Run anyway**.

A copy started from the unzipped folder opens its own installer window the first time: choose a folder and the shortcuts, and it copies itself there. **ClipWorks-Setup.exe** from the same release does the same in one step (it downloads about 230 MB, checks it, and opens the installer). A copy installed either way is not updated; BaseWorks keeps the copy it installs up to date, and ClipWorks never checks for updates itself.

The very first time it opens, ClipWorks gives a short, skippable tour of its features; after an update it shows what changed. Its settings, cache, AI models and `agent.json` are in `%APPDATA%\ClipWorks`. A copy BaseWorks installed also keeps its projects, renders and the AI tools' files in its ClipWorks folder inside your Works folder.

## User guide

The [ClipWorks User Guide](docs/user-guide/ClipWorks%20User%20Guide.pdf) (PDF) covers installing, every page, the AI tools, connecting an AI agent, the keyboard shortcuts, and troubleshooting. It is also installed beside the program.

## AI agents

While ClipWorks is open, AI agents that speak MCP (Claude Code, Codex, Claude Desktop, Cursor, Hermes and others) can work on the open project. **BaseWorks** connects those five to every installed Works app at once from its AI APPS page: it adds the `clipworks` entry, which runs Works Connector, to each AI app's MCP settings. **Settings > AI AGENTS** shows which AI apps BaseWorks connected ClipWorks to, as it last saw them, and CONNECT IN BASEWORKS opens that page (`aiApps`, `suitePath` and `connectorPath` in `install.json`, which BaseWorks keeps up to date and ClipWorks reads each time the panel opens). A copy without BaseWorks uses ClipWorks' bridge (`mcp-stdio.js`, run by ClipWorks' own exe), and Settings > AI AGENTS has the setup to copy into the AI app. Starting the AI app doesn't open ClipWorks: while ClipWorks is closed the session is answered without it (the tool list ClipWorks keeps in `agent-tools.json`, or the `agent-tools.default.json` a build ships with), and ClipWorks opens only when an agent uses one of its tools. The local server answers only programs on this computer (127.0.0.1, port 47811 or `BF_MCP_PORT`, or a free one when another program has it) and only with the key in `%APPDATA%\ClipWorks\agent.json`. See the user guide, Chapter 10, Section III.

## Building from source

Needs Windows 10 or 11, Node.js, and ffmpeg 9 with the whisper filter (the gyan.dev full build).

- `npm install`, then `npm start` runs the editor from the source, using ffmpeg from the PATH (or `WORKS_FFMPEG` and `WORKS_FFPROBE`).
- `node qa/mcp-check.mjs` checks the agent server, the bridge, the setup snippets and reading `install.json` without starting the app, in a temp folder (it never reads or changes this computer's AI apps). `node qa/welcome-check.mjs` checks the welcome tour and What's new texts, and `node qa/render-args-check.mjs` the render tool's arguments, also without the app.
- `node scripts/package.js` builds `dist/ClipWorks` and `dist/ClipWorks.zip`. It takes ffmpeg from `vendor/ffmpeg` (the gyan.dev 9.0.1 full_build-shared, unpacked) when that folder exists, otherwise from the PATH.
- `node scripts/release.js` builds a release in `dist/release/<version>`: the runtime, ffmpeg and app parts, `manifest.json`, and `ClipWorks-Setup.exe` (compiled with Windows' own C# compiler).
- A `v*` tag (e.g. `v0.4.0`) builds and publishes a version (`.github/workflows/release.yml`). The tag must match `package.json`'s version, and `CHANGELOG.md` must have that version's section, which becomes the release notes. On GitHub it downloads the same ffmpeg build (checked by its SHA-256 and for the whisper filter), runs `scripts/package.js` and `scripts/release.js`, checks the zip, and makes the GitHub release: `ClipWorks.zip`, `ClipWorks.zip.sha256`, and the setup program with its parts. No secrets are needed. To publish a tag again, run the Release workflow by hand with the tag.

## Licences

ClipWorks itself is MIT ([LICENSE](LICENSE)). Third-party licences (ffmpeg GPL v3, Electron/Chromium, ONNX Runtime Web, Piper and espeak-ng, and the AI models) are listed in [README-SHARE.txt](README-SHARE.txt), which ships with the program as README.txt.
