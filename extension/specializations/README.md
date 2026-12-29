# Writing a Daycat specialization

A specialization answers two questions. What can we recover from this particular window? How can we reopen it without disturbing another window?

Imagine two Firefox windows showing the same page. One contains research tabs and the other contains personal tabs. Only the research window is marked. Switching away should close that window normally. Returning should reopen its tabs in order, in the same profile and position. The personal window must stay untouched throughout.

## Respect the context rules

[`switcher.js`](../switcher.js) decides which windows to close and reopen. Keep these decisions out of app helpers.

| Action | Expected behavior |
| --- | --- |
| Switch to a tag manually or through the calendar | Keep unmarked windows and windows shared with the destination open. Close eligible outgoing windows. Reopen missing windows for the destination once. |
| Reach a calendar gap | Leave every window alone. |
| Choose **No context** | Request a normal close for every eligible marked window. |
| Close a window manually in a context | Remove only the active mark. Preserve other memberships. A Daycat-initiated close preserves all marks. |
| Reload Daycat | Reattach marks to verified live windows without replaying a switch. |
| Confirm logout, reboot or power-off | Preserve the last complete state and all marks. Let GNOME close the apps. |
| Sign in again | Restore the last choice of pinned tag, **No context** or **Follow calendar**. Reopen saved windows only for the active tag. Never match old process IDs or window sequences to the new desktop. |

## Capture one window

- Follow the marked window as its contents change. Refresh on relevant signals and capture again just before closing. A user can open a different document after marking the window.
- Prefer a per-window API or a stable app window ID. Several windows can share a process, title or size. Use those clues only when they identify a unique match. Never borrow another window’s state.
- Keep expensive reads outside GNOME Shell. Bound input sizes, debounce updates and cancel pending work when the window disappears or Daycat stops. Ignore late results from older captures.
- Expect delayed session writes. Retry briefly and retain the last verified browser tabs for that exact window during a temporary read failure. A stale snapshot alone must never authorize closing a changed document.

The [Firefox reader](firefox/tabs.py) checks the selected tab title and can match either the visible frame or the buffer including shadows. The [Chromium reader](chromium/tabs.py) shares parsing between Brave and Chrome and tracks a browser window ID.

### Browser startup

When the browser has no open windows, [the helper](browser.py) checks the saved profile’s startup preference and current session file. It returns only a launch decision. It never changes browser preferences or searches older backups.

- If the browser will restore one window with the same ordered URLs, launch the profile without URLs. Two tabs with the same URL are still two tabs.
- If that window has different URLs, let it open unmarked, then launch the context in a new window.
- If the browser is running, session restore is off, or the helper cannot verify a single window, launch with the saved URLs. An unreadable or multi-window session can still cause duplicates if the browser restores it too.

If two live windows have identical dimensions and no distinguishing title or activity time, retain the last verified tabs for the marked window. Recent changes can be missing until a later capture identifies it.

## Close and restore safely

| Situation | What to do |
| --- | --- |
| No usable launcher or layout | Leave the window open. |
| Valid launcher and layout, but no identifiable contents | Return `null` for app content. Daycat can still request a normal close and relaunch the app. Document what may be lost. |
| Save prompt or declined close | Let the user decide. Treat the window as closed only after GNOME confirms it. Never kill the process or hide the window to simulate closing it. |
| Known saved file is unavailable or launch fails | Keep the snapshot for another attempt. Avoid launching a blank replacement. |
| Saved data is invalid or from an unsupported version | Defer the record intact. Never execute it or replace it with an empty state. |

Use the installed launcher and pass validated arguments directly. Request a new window where possible. Avoid global session restore, redirecting an existing window or changing app preferences. The [Brave prompt helper](brave/close.py) handles only the newly identified tab-close warning for the outgoing window during a Daycat switch.

Bind marks only to the new window identified by the launch. Let [WindowKeep and Daycat](../windowLayouts.js) handle placement. Any extra geometry corrections should be brief and stop when the user moves the window or the monitor layout changes.

## Keep saved data private and readable

Save only what reopening needs, such as a local document URI, working directory or ordered list of regular tab URLs. Exclude private tabs, credentials, window titles, shell commands and form contents. URLs can contain sensitive query strings. Keep them out of logs, error messages and test fixtures with real user data.

Register the desktop ID, app kind, version and readers in [`windowProtocols.js`](../windowProtocols.js). Start at version 1. Apps that share a parser can evolve independently. Validate helper output and saved data before use. For incompatible changes, add a new reader, keep previous readers and migrate in memory. Use the existing [private snapshot store and recovery rules](../../docs/window-state.md#compatibility-contract).

## Saved state example

Daycat stores one JSON record per marked window in `records`. Here’s the `application` field for a Brave window with two tabs, taken from the [complete version 1 snapshot](../../tests/fixtures/context-v1.json).

```json
{
  "appId": "brave-browser.desktop",
  "version": 1,
  "data": {
    "kind": "brave",
    "profile": "Default",
    "id": 5,
    "urls": [
      "https://example.org/reading",
      "file:///tmp/notes.pdf"
    ]
  }
}
```

Your specialization returns the contents of `data`. Daycat adds the launcher’s `appId` and the app’s protocol `version`. Here, `data.id` identifies the window in Brave’s session and `urls` preserves tab order. Use `data: null` for a launcher-only restore.

The surrounding record has its own persistent `id`, context `tags` such as `[["study", "Study"]]`, and a WindowKeep `layout` for placement. Its `live` field holds the GNOME window sequence and process ID while open, or `null` while waiting to reopen.

## Before opening a pull request

1. Put new helpers in an app-specific folder here. Wire capture into [`windowState.js`](../windowState.js) and launch behavior into [`windowLayouts.js`](../windowLayouts.js). Check that the packaged extension includes the helper.
2. Add [tests](../../tests/) with fictional data. Cover two similar windows, changed contents, ambiguous matches, delayed writes and unreadable state. Keep [old fixtures](../../tests/fixtures/) unchanged to exercise compatibility.
3. Run `make test` from the repository root. For a desktop check, use a disposable profile. Try reopening with the app fully closed and with an unmarked window still running. Verify contents, marks, workspace, monitor and frame.
4. Update the [supported apps table](../../README.md#supported-apps-for-context-saving) with dependencies and limits. State which cases you tested.
