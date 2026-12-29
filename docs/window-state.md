# Daycat window recovery

## Restarting and signing in

- **Same GNOME Shell** — `./restart.sh` resumes your context choice, window marks and windows waiting to reopen. Daycat only binds a mark to the same compositor window and process. A reload alone does not repeat the last context switch.
- **Logout, reboot or power-off** — when GNOME confirms the exit, Daycat temporarily enters **No context**, saves the layout and lets GNOME close the windows. This keeps all marks. Closing a window yourself removes its marks for all active contexts and preserves the others.
- **New login** — Daycat remembers your choice even if no windows were marked. **No context** leaves marked windows closed. **Follow calendar** checks the current schedule. Any extra contexts pinned alongside the calendar stay pinned, even during gaps. WindowKeep reopens each matching window once. Old window IDs never bind to existing windows in the new session.
- **Older sessions** — press **Super → 🐈 → Recover earlier session** and choose a timestamp to import additional windows. Daycat skips known IDs. If you have no marks or manual choice, it also imports the saved selection. **No context** keeps windows waiting. During a gap, explicit recovery can reopen windows recorded as live.

While Calendar loads, the ruler can show a preview for the same date and time zone. Daycat keeps one day of interval times, color indices and checkmarks in GNOME settings. Only events from Calendar can trigger automatic switching.

Recovery uses the most recent readable snapshot. A crash or sudden loss of power can skip the final save. Save your documents before switching. App state can lag a recent edit, tab change or move. Daycat cannot recreate unsaved work, terminal jobs or private tabs. Without WindowKeep, marks can survive an extension reload, but a mark alone cannot relaunch a window.

## Tiled windows

Daycat saves the split for each marked window. With Ubuntu Tiling Assistant, it also records the floating bounds from before tiling and the IDs of other marked windows in the group. Returning to a context reconnects compatible tiles on the same workspace and monitor. Without a compatible tiler, Daycat restores the split as window positions and sizes.

The optional `layout.windows[0].tiling` object has its own version. Version 1 stores `rect` before gaps and `untiled` (when available) as fractions of the work area. The `partners` array uses persistent Daycat window IDs. Older snapshots can recover side placement from vertical maximization and bounds, but lack the original groups and floating sizes.

## Privacy and backups

Daycat stores private JSON files under `$XDG_STATE_HOME/daycat/contexts/v1/` (normally `~/.local/state/daycat/contexts/v1/`). Each GNOME Shell gets a separate folder. This follows the [XDG Base Directory specification](https://specifications.freedesktop.org/basedir/latest/).

The files contain tags, window placement, app IDs, local paths and regular browser URLs, which can include sensitive query strings. Daycat omits window titles and commands. New folders use mode `0700` and files use `0600`. These files are **not encrypted**.

To back up or remove history, select [Level 0 · Indicator only](../README.md#usage-levels) to pause saving, then copy or remove the relevant session folders. Older sessions remain until removed. WindowKeep’s manually saved layouts are separate.

If saving fails when you pause, Daycat keeps unsaved changes in memory until you resume or disable the extension. Resolve the save error before removing history.

## Compatibility contract

Version 1 starts with this release. Earlier builds kept marks in memory and have no files to import.

- The envelope version covers selection, logical window IDs and tags. A GNOME [window sequence](https://mutter.gnome.org/meta/method.Window.get_stable_sequence.html) only identifies a live window within its original Shell. A logical ID follows a marked window through close and reopen.
- A ruler click adds an optional `manual.marker`, a digest of the local date, calendar occurrence ID and normalized tags. It locates the cat after a reload. A missing or unreadable marker leaves the pinned tag intact.
- `manual.others` holds additional explicit pins. With `manual.follow` set to `true`, Daycat combines those pins and the primary pin with the live calendar. An omitted flag keeps a manual selection fixed. The applied keys in `target` and `otherTargets` are only reused during the same login.
- WindowKeep validates the layout against its own schema before launch. The app payload has a separate desktop ID and protocol version. New writers should add a reader for their version in [windowProtocols.js](../extension/windowProtocols.js), retain old readers, and test [the original fixture](../tests/fixtures/context-v1.json). Convert in memory and write a fresh checkpoint. A new envelope format needs its own directory and an explicit reader for older directories.
- Saves use increasing generation numbers. The newest readable checkpoint wins. Daycat normally keeps two generations per session. A damaged file is left in place for recovery. Unsupported records are carried forward without launching them, and their original checkpoint is kept. If saving fails, the previous checkpoint remains available.

## Maintaining contexts

| Change | Where to start | Rule to test |
|---|---|---|
| Tag parsing and selection | [contexts.js](../extension/contexts.js) | Hover and click use the same plan. A tag identifies windows, a marker identifies an occurrence. |
| Ruler input and placement | [ruler.js](../extension/ruler.js) and [timeline.js](../extension/timeline.js) | At Level 1, hover shows a label and clicks open the agenda. Clock ticks move only the time cat. |
| Window switching | [switcher.js](../extension/switcher.js) | A gap leaves windows alone. **No context** closes eligible marked windows. Shared windows stay open. |
| Saving and recovery | [contextState.js](../extension/contextState.js) and [contextStore.js](../extension/contextStore.js) | Round-trip the original fixture and preserve unsupported records. |

Run `make test` before a live reload. Run `make test-calendar` for calendar integration in a temporary profile.
