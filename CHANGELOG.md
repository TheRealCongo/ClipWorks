<!-- ClipWorks shows the newest section in a "What's new" popup the first time someone opens an update, so write it for
     them: a few short lines in plain words about what changed for them, no file, code or internal names. Newest first; each
     version is a "## 0.1.5" heading with one-line "- " bullets (three or so). This comment never shows in the app. -->

## Unreleased

- A new look, shared by all the Works apps. ClipWorks now has a solid violet strip down the left edge with its name, buttons to open the other Works apps, and the Project manager, Keyboard customization, Settings and Help buttons. Help holds the Welcome tour and What's new.
- Light, Dark and High contrast themes. Light is the default; choose another in Settings under Appearance. The picture, the timelines, the scopes and the node graphs stay dark in every theme. The accent colour is now called App colour and starts as ClipWorks violet (your old accent choice is not carried over; pick another there if you like).
- The page tabs (Media to Deliver) moved to the top, with Project, Timeline, Format and Timecode beside them. The Panels buttons that used to sit up there are now on the right of the toolbar below.
- New, Open, Save, Import, Undo and Redo moved from the bottom bar to the left of the toolbar. Snap and Link, and a note on whether the project is saved, are in the bar along the bottom.
- Press Ctrl+K, or choose Search commands, to find and run any command: pages, panels, project actions, Quick export, Settings and the keyboard shortcuts. Esc closes it.
- Labels are in sentence case ("Media pool", not "MEDIA POOL").
- Starting ClipWorks again while it is already open brings the open window forward instead of opening a second copy. A project file given to the second start opens in the first window.

## 0.4.0

- A new name: ClipWorks. The editor is now called ClipWorks and is one of the Works apps. BaseWorks installs and updates it, and it also runs on its own: download it from the release page, unzip it and start it.
- Now open source. ClipWorks is free and open source under the MIT licence.
- A new icon on the taskbar, the desktop shortcut, the window and the installer.
- Settings and downloaded AI models have a new home, a ClipWorks folder of their own in your user profile, so each AI model downloads again the first time a tool needs it. When BaseWorks installed ClipWorks, your projects, renders and the AI tools' files go in the ClipWorks folder inside your Works folder.
- Projects are now saved as ClipWorks project files. Projects saved by earlier versions still open, and are saved in the new format from then on.

## 0.3.0

- New Promo effects. Strip Split opens a tilted black-and-white strip through the middle of the picture and pushes the two halves apart; put it on an adjustment clip to run it across several shots. Choose a vertical or horizontal split.
- Bodycam makes footage look like a body camera: a round, bulging lens with dark corners and colour fringing, pushed exposure and a cooler picture. Add Bodycam Overlay from Titles for the camera's corner stamp and change its text for each job.
- New transition: Exposure Flash. The picture flickers bright into the cut, dips for a frame, then flashes overexposed and settles, in about a quarter of a second.

## 0.2.0

- Renders are much faster, most of all on long timelines with many clips: a 2-minute promo that took over an hour and a half now renders in about 6 minutes, with the same picture and sound.
- Long renders now go in parts of about 15 seconds that are joined into one file. The render queue shows which part is running, and the time left is for the whole render.
- Clips with a composite mode, such as Screen, no longer slow down the rest of the render.
- An audio-only render in Opus is now saved as an .opus file.
- When an AI app asks ClipWorks for a setting or option it can't use, ClipWorks now says so and names it, instead of quietly ignoring it.

## 0.1.9

- Connecting AI apps has moved to the launcher's AI APPS page, which now includes Hermes. Settings › AI AGENTS shows which AI apps are connected and opens the launcher to change that.
- AI apps you already connected stay connected; there is nothing to redo.

## 0.1.8

- Text to speech can now speak in the voice of a clip: choose Chatterbox, pick a few seconds of someone talking from the media pool, and type what they should say. Tags like [laugh], [sigh] or [whispering] are performed. Only use a person's voice with their permission. ClipWorks stays usable while it speaks, with a progress bar, and STOP ends a line.
- AI apps can do the same: give them a voice clip and the words, and the line lands on your timeline.
- Chatterbox needs a graphics card that supports WebGPU and downloads its model (about 1.4 GB) the first time.
- Pictures on the timeline now show for their whole length in renders and in the frames AI apps look at. Before, only their first frame showed and the rest was black.
- Renders no longer flash black for a frame at cuts, and each clip now starts on its exact first frame. Subtitles, titles and transitions start on their frame too, and the sound has no tiny gaps or clicks at cuts.
- Keyframes set to Hold now change on their own frame, in renders and in the viewer. Before, they often changed one frame late.
- Long subtitles burned into a render now wrap onto more lines inside the picture instead of running off both sides, and the viewer shows the same lines. Line breaks you type still work.
- Long clips get their thumbnails on the timeline in seconds instead of minutes (a 25-minute clip took over 7).
- When an AI app puts a clip on a track that doesn't exist yet, such as A3, ClipWorks now adds that track instead of using another one. A track name ClipWorks can't use is refused, with the list of tracks.
- Task Manager now lists the editor by its own name instead of Electron.
- A message at the bottom of the window no longer blocks the right-click menu item under it.
- AI apps can place a sound that is already in the media pool again. Before, that failed.
- The sound library on the Audio page now places a sound that is already in the media pool. Before, pressing + did nothing.
- Title settings that change in steps, such as a colour, now change on their keyframe instead of one frame late, in the viewer and in renders.

## 0.1.7

- AI apps now reach ClipWorks through the launcher's connector, so ClipWorks no longer pops open or runs in the background unless you open it or ask an AI to use it. If an AI app was connected, ClipWorks updates its connection for you.

## 0.1.6

- The AI models and the speech engine are checked against known checksums as they download. A download that doesn't match is removed and can be tried again.
- Web links open in your browser, never inside ClipWorks' window.

## 0.1.5

- The launcher now installs and updates ClipWorks, so ClipWorks no longer updates itself.
- Saving, opening and your first render now start in your work folder from the launcher, and the files the AI tools make are kept there too.
- Nothing you already have was moved.
- Connect AI apps like Claude, Codex and Cursor to ClipWorks from Settings in one click; the connection now needs a key from ClipWorks, which Connect sets up.
