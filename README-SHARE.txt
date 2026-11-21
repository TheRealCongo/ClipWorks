CLIPWORKS
========

A non-linear video editor with Media, Photo, Cut, Edit, Graphics, Color, Audio and Deliver pages,
AI tools that run on this computer, and any MCP-capable AI agent as an assistant. ClipWorks is one of the
Works apps: BaseWorks installs and updates them, and ClipWorks also runs on its own.

USER GUIDE
"ClipWorks User Guide.pdf", in this folder, is the how-to: installing and the optional AI models, every page,
the AI tools, connecting an AI agent, the keyboard shortcuts, and troubleshooting. Any PDF reader opens it.

QUICK START
1. Run ClipWorks.exe in this folder. The first time, it opens its installer: choose the install folder, the
   shortcuts and the AI models, then INSTALL. Windows may warn that it is unrecognised, as it is not code-signed:
   choose "More info", then "Run anyway". (User guide, paragraph 1-5.)
   Or install ClipWorks with BaseWorks, the launcher for the Works apps: BaseWorks installs it, keeps it up to date
   and opens it. (User guide, paragraph 1-2.)
2. The very first time it opens, a short tour of its features (skip it if you like); after each update, what's new.
3. The AI models download the first time you use each tool, unless you picked them in the installer.
ClipWorks never checks for updates itself: a copy installed without BaseWorks is not updated.
ClipWorks-Setup.exe (from the release page) downloads ClipWorks (about 230 MB) and opens the same installer.
Scripted install: ClipWorks-Setup.exe --install-to="D:\Apps" (options: --no-shortcuts, and --models=all, --models=none
or a list such as --models=yunet,esrgan; the default is none).
Settings, the cache and the AI models are kept in %APPDATA%\ClipWorks. A copy BaseWorks installed keeps your work in
the ClipWorks folder inside your Works folder: project dialogs start in Projects, the AI tools' files go in Media, and
a project's first render location starts in Renders. (User guide, paragraph 1-3.)
To remove it, press UNINSTALL in BaseWorks; for a copy installed without it, delete its folder and its shortcuts.
To connect an AI agent (Claude Code, Codex, Claude Desktop, Cursor, Hermes and others), use BaseWorks' AI APPS page
(Settings > AI AGENTS opens it); without BaseWorks, copy the setup from Settings > AI AGENTS into the AI app (user
guide, Chapter 10).

NEEDS
Windows 10 or 11 (64-bit), and an internet connection to install and update. ffmpeg is included (resources\bin); nothing
else is needed. A graphics card helps playback, effects and the AI tools.

LICENCES
ClipWorks: MIT, Copyright (c) 2026 TheRealCongo (resources\app\LICENSE). Source: https://github.com/TheRealCongo/ClipWorks
ffmpeg: GPL v3 (resources\bin\FFMPEG-LICENSE.txt), gyan.dev's 9.0.1 full_build-shared, unchanged (its version list:
  resources\bin\FFMPEG-README.txt). Its complete corresponding source, at no charge: ClipWorks-GPL-sources.zip, attached
  to every ClipWorks release at https://github.com/TheRealCongo/ClipWorks/releases (FFmpeg at the commit gyan.dev names and
  each of its libraries at the version that list gives; SOURCES.txt inside lists every one). Written offer: if that file
  is ever missing, TheRealCongo will provide the same source on request through
  https://github.com/TheRealCongo/ClipWorks/issues, for at least three years after the last release that contained this
  ffmpeg, at no charge beyond the cost of physically performing the transfer.
Electron/Chromium: LICENSE and LICENSES.chromium.html in this folder.
Whisper speech model (downloaded on first use): MIT, https://huggingface.co/ggerganov/whisper.cpp
ONNX Runtime Web (runs the AI tools' models): MIT, Microsoft, https://github.com/microsoft/onnxruntime
AI tool models (downloaded on first use): YuNet face detector, MIT (OpenCV Zoo); HT-Demucs, MIT (Meta; ONNX export
  huggingface.co/adowu/htdemucs-onnx); Depth Anything V2 Small, Apache-2.0; SAM 2.1 tiny, Apache-2.0 (Meta; ONNX exports
  huggingface.co/onnx-community); Real-ESRGAN general x4 (compact), BSD-3-Clause (Xintao Wang; ONNX export
  huggingface.co/TheGuy444/Real-ESRGAN-ONNX); SFace face recognition, Apache-2.0 (OpenCV Zoo); CLIP ViT-B/32, MIT (OpenAI;
  ONNX export huggingface.co/Xenova/clip-vit-base-patch32).
Speech engine (downloaded on first use): Piper, MIT (github.com/rhasspy/piper), which includes espeak-ng, GPL-3.0
  (source: github.com/espeak-ng/espeak-ng). Voice: Piper's en_US libritts_r medium, trained on LibriTTS-R (CC BY 4.0,
  openslr.org/141) and fine-tuned from Piper's lessac voice, whose data licence (Blizzard 2013 Lessac) allows research use
  only and forbids commercial use; treat generated voice as not cleared for commercial work.
Voice from a clip (downloaded on first use): Chatterbox-Turbo, MIT, Resemble AI (huggingface.co/ResembleAI/chatterbox-turbo-ONNX).
  It speaks in the voice of the clip it is given: only use a person's voice with their permission.
