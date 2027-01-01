---
title: Screenshots & recordings
description: "Download the QA Session device screen as a PNG, or record it as a video. Recordings stay in the build's Recordings tab for 72 hours for any teammate to download."
---

# Screenshots & recordings

You can keep what you saw in a [QA Session](/testing/qa-session) as an image or a video, for a bug report or a [comment](/testing/comments).

## Screenshots {#screenshots}

Press the camera button in the toolbar (**Screenshot**) or <kbd>⌘</kbd> <kbd>S</kbd>, and the current device screen downloads as `tapflow-<timestamp>.png`. The file is saved only on your computer and, unlike a recording, is not shared with the team.

## Recordings {#recordings}

1. Press the record button in the toolbar (**Start recording**) or <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>Y</kbd>. The button turns red while recording.
2. Press it again (**Stop recording**) to stop. The video is saved to the relay (the tapflow server that serves the dashboard), and the button shows a spinner while it saves. Keep the tab open until it finishes.
3. When saving finishes, the video also downloads to your computer.

Stop the recording before you leave the session: leaving while recording discards the video. Switching to another browser tab or minimising the window stops the recording and saves it.

Recordings collect in the build's **Recordings** tab, in the panel on the right of the QA Session page. Each row shows when the recording was made, how long until it expires (such as **Expires in 2d**) and its file size. **Download** saves a copy to your computer. Every teammate who opens the same build sees this list.

A recording shows the device as it is drawn on the page: on iOS the device frame is included, and on both platforms your clicks and drags are drawn as white marks, as on the page. Start a recording with the device turned to landscape, and the video is landscape too. If you turn or fold the device during a recording, the video keeps the size it started with and the device is fitted inside it.

The video format depends on your browser: `.mp4` where the browser can record MP4 (H.264), and `.webm` otherwise.

## Platform support {#platform-support}

| | iOS | Android |
|---|---|---|
| Screenshots | Yes | Yes |
| Recordings | Yes | Yes |

## Limits {#limits}

- Recordings are kept for 72 hours. An expired recording leaves the list, and the relay deletes its file once a day. There is no way to delete a single recording before then. Download anything you want to keep.
- One recording can be up to 2 GB, unless your operator changed the limit (`TAPFLOW_MAX_RECORDING_BYTES`).
- A recording has no sound.
- <kbd>⌘</kbd> <kbd>S</kbd> and <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>Y</kbd> do not work while the cursor is in one of the dashboard's text fields, or while the **Capture flow** dialog is open.

## Troubleshooting {#troubleshooting}

- **A recording is missing from the Recordings tab.** It may have expired after 72 hours, the session ended or you left it while recording, or you closed the tab while it was saving. A recording that could not be uploaded is not in the list either.
- **The recording could not be uploaded.** The notice gives the reason, for example that the recording is over the size limit. Click **Save recording** to download the file to your computer. The notice stays until you click **Discard**, which throws that copy away. Closing or reloading the tab before you save loses it too. If the connection dropped during the upload, the relay may already have saved the recording. To check, switch to the **Comments** tab and back to **Recordings**.
- **Couldn't load recordings.** means the list could not be fetched. Reload the page.

## Related {#related}

- [QA Session](/testing/qa-session): everything a session offers, and keyboard shortcuts
- [Comments](/testing/comments): attaching a screenshot to share it with the team
- [Flow Runs](/automation/runs#flow-video): videos of flow runs, which are kept separately with their own retention settings
