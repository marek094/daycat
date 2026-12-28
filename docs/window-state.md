# Daycat window recovery

## Restarting and signing in

- **Same GNOME Shell** — `./restart.sh` resumes your context choice, window marks and windows waiting to reopen. Daycat only binds a mark to the same compositor window and process. A reload alone does not repeat the last context switch.
- **New login** — enable WindowKeep, press **Super → 🐈 → Recover earlier session**, then choose a timestamp. Daycat imports saved windows without assigning old marks to existing windows. The first import restores the saved selection if you have no marks or manual selection. Otherwise your current selection wins.
- **Recovery** — windows for the active context reopen. Others wait for their context. **No context** leaves them waiting. During a calendar gap, explicit recovery opens windows recorded as live. Importing the same records again skips windows Daycat already tracks.

Recovery uses the most recent available snapshot. Save your documents before switching. App state can lag a recent edit, tab change or move. Daycat cannot recreate unsaved work, terminal jobs, or private tabs. Without WindowKeep, marks can survive an extension reload, but a mark alone cannot relaunch a window.

## Tiled windows

Daycat saves the split for each marked window. With Ubuntu Tiling Assistant, it also records the floating bounds from before tiling and the IDs of other marked windows in the group. Returning to a context reconnects compatible tiles on the same workspace and monitor. Without a compatible tiler, Daycat restores the split as window positions and sizes.

The optional `layout.windows[0].tiling` object has its own version. Version 1 stores `rect` before gaps and `untiled` (when available) as fractions of the work area. The `partners` array uses persistent Daycat window IDs. Older snapshots can recover side placement from vertical maximization and bounds, but lack the original groups and floating sizes.

## Privacy and backups

Daycat stores private JSON files under `$XDG_STATE_HOME/daycat/contexts/v1/` (normally `~/.local/state/daycat/contexts/v1/`). Each GNOME Shell gets a separate folder. This follows the [XDG Base Directory specification](https://specifications.freedesktop.org/basedir/latest/).

The files contain tags, window placement, app IDs, local paths and regular browser URLs, which can include sensitive query strings. Daycat omits window titles and commands. New folders use mode `0700` and files use `0600`. These files are **not encrypted**. Turning contexts off pauses saving and keeps the existing files.

To back up or remove history, turn off **Window contexts** and copy or remove the relevant session folders. Older sessions remain until removed. WindowKeep’s manually saved layouts are separate.

## Compatibility contract

Version 1 starts with this release. Earlier builds kept marks in memory and have no files to import.

- The envelope version covers selection, logical window IDs and tags. A GNOME [window sequence](https://mutter.gnome.org/meta/method.Window.get_stable_sequence.html) only identifies a live window within its original Shell. A logical ID follows a marked window through close and reopen.
- WindowKeep validates the layout against its own schema before launch. The app payload has a separate desktop ID and protocol version. New writers should add a reader for their version in [windowProtocols.js](../extension/windowProtocols.js), retain old readers, and test [the original fixture](../tests/fixtures/context-v1.json). Convert in memory and write a fresh checkpoint. A new envelope format needs its own directory and an explicit reader for older directories.
- Saves use increasing generation numbers. The newest readable checkpoint wins. Daycat normally keeps two generations per session. A damaged file is left in place for recovery. Unsupported records are carried forward without launching them, and their original checkpoint is kept. If saving fails, the previous checkpoint remains available.
