# Daycat 🐈

A daily timeline for the GNOME Shell top bar.

![Daycat’s timeline in the GNOME top panel](docs/preview.png)

## Usage levels

**Shift-click** the ruler and open **⚙ Daycat preferences → Usage level**. [Compare the levels](docs/README.md) or select a guide below.

| Level | What you can do |
| --- | --- |
| [**0 · Indicator only**](docs/levels/level-0.md) | See your day, open the agenda and track focus sessions. Window contexts are paused. |
| [**1 · Window contexts**](docs/levels/level-1.md) | Group windows by [calendar tag](#window-contexts-guide). Follow your calendar or switch with **Super → 🐈**. Ruler clicks still open the agenda. |
| [**2 · Indicator controls**](docs/levels/level-2.md) (default) | Click a tagged interval to pin its context. Click [either cat](#reading-the-cats) to resume the calendar. |
| [**3 · Multiple contexts**](docs/levels/level-3.md) | Follow overlapping events, check [several contexts](#multiple-contexts) in the overview or **Ctrl-click** intervals to add kitties. |
| [**4 · Panel context menu**](docs/levels/level-4.md) | Switch contexts just left of **Activities**. [Confirm before closing a marked window](#closing-windows-at-level-4). |

### Smart notifications

Turn on **⚙ → Smart notifications** for a reminder **2 minutes** ahead. Adjust the lead time and the **10-minute** extension there. Event start announcements are optional. GNOME’s Do Not Disturb setting applies.

| Level | Reminder and actions |
| --- | --- |
| **0** | An event is ending. Click to review calendar changes. |
| **1** | A context switch is coming. Preview window counts, **Stay 10 min**, **Switch now** or **Finish Pomodoro** if a timer is running past the switch. |
| **2** | A ghost cat marks a temporary choice. Click the time cat to resume early. |
| **3** | **Keep both** lets the next context start on time. A kitty keeps the outgoing context open temporarily. |
| **4** | The same actions are also in the panel menu. |

With **Follow calendar**, a 10-minute delay at 14:00 ends at 14:10, even if you click at 13:58. Daycat resumes the live schedule and keeps your extra pins. Temporary actions leave calendar times unchanged and expire on restart. A manual selection or **No context** silences switch reminders.

Click the notification to review new times in the agenda. **Extend** uses free time. **Borrow** starts the next event later and keeps its end time. **Extend and postpone** moves the entire next event. **Undo calendar change** reverses the last change while the events are unchanged. Only writable, standalone events created in Daycat on the same calendar are eligible. Meetings and recurring events stay untouched.

## Features

- The orange cat tracks the time (default 07:00–22:00).
- Click a time to schedule in 15-minute steps or type exact times (`09:07` or `0907`).
- Place five-minute ticks at the top or bottom under **⚙ → Tick position**.
- GNOME Calendar events sync live and stack when they overlap. A same-day restart shows the last ruler while Calendar loads.
- Match colors by calendar category or title prefix (`Sport: Tennis`, `Sport: Run`).
- With WindowKeep, preview how many windows would close or reopen. Restore [supported apps](#supported-apps-for-context-saving) at login or when an event starts.
- Choose Neon, Pastel, Monochrome or Adwaita under **⚙ → Interval colors**.
- Check off events without changing your calendar.
- Show live and recorded sessions from **GNOME Pomodoro**, **Focus Timer**, or both behind calendar events.

## Install

Daycat supports GNOME Shell 46 and 50. Check your version with `gnome-shell --version`.

### GNOME Calendar and Daycat

On **Ubuntu 24.04 LTS (GNOME 46)** or **Ubuntu 26.04 LTS (GNOME 50)**, install [GNOME Calendar](https://packages.ubuntu.com/gnome-calendar), Evolution Data Server and the tools needed to build Daycat.

```sh
sudo apt update
sudo apt install gnome-calendar evolution-data-server git make gjs unzip python3-gi
```

Open **Calendar** and select the calendars you want to see. Daycat reads events from those calendars through Evolution Data Server.

Then install Daycat.

```sh
git clone https://github.com/marek094/daycat.git
cd daycat
./restart.sh
```

Follow any first-run instructions. Rerun `./restart.sh` after updating.

With Dash to Panel, set **Center box → Monitor Center** and move **Date menu** to the right.

### Window contexts and WindowKeep (optional)

Daycat lets you group windows by calendar tag. Add [WindowKeep](https://github.com/rithakith/windowkeep) on GNOME 50 Wayland to close and reopen marked windows across monitors and workspaces. [Set up your first context](#window-contexts-guide).

Daycat requests a normal close and respects save prompts. **Save your work first.** If the contents can’t be identified, Daycat still closes the window and relaunches the app on return. Windows without a usable launcher stay open.

#### Supported apps for context saving

| App | What Daycat restores on a context switch |
| --- | --- |
| Brave, Google Chrome, Mozilla Firefox (including ESR) | Web and local file tabs in their original order and profile. Private tabs, form data and browsing history are excluded. |
| VS Code and VS Code Insiders | Local project folder. VS Code handles editor recovery. |
| GNOME Files (Nautilus) | Local folders, each in a separately marked window. |
| Document Viewer (Papers or Evince) | The open local PDF. |
| Xournal++ | Saved `.xopp` notebook. |
| Ptyxis and GNOME Terminal | Tab working directories in fresh shells. Running jobs and scrollback are lost. |
| GNOME Console, Ghostty, kitty, Alacritty and other apps with a usable launcher | App launch and window placement only. |

Want Daycat to restore more of your app’s state? See [Writing a Daycat specialization](extension/specializations/README.md).

When the browser will restore the same single window, Daycat lets it reopen the tabs once. Otherwise Daycat passes saved URLs as launch arguments. Recent tab changes may be missing until the browser saves its session. Firefox requires `liblz4-1`.

Brave keeps your manual close warning. During a switch, Daycat confirms **Close all tabs?** only when GNOME accessibility (`gir1.2-atspi-2.0`) identifies the marked window and its new prompt.

#### Preview window contexts

Try Daycat and WindowKeep in a temporary desktop on GNOME 50 Wayland with Dash to Panel and Node.js.

```sh
git submodule update --init external/windowkeep
./symulate.sh --windowkeep
```

Open **WindowKeep Test** from the panel. Create a tagged event like `Work: Review` to try marking windows. Closing the preview discards its layouts. Use fixed workspaces on GNOME 50.1.

### GNOME Pomodoro and Focus Timer (optional)

In **⚙ → Focus sessions**, switch **GNOME Pomodoro** and **Focus Timer** on or off independently. Both are on by default. Daycat works with either app alone, both together, or no timer.

When both are on, Daycat combines their histories and live sessions on the ruler. Overlapping time appears once, with the live color wherever a session is active. Breaks are excluded. Daycat reads the databases in place, so you can switch apps without copying or changing your history.

#### GNOME Pomodoro

On **Ubuntu 24.04 LTS**, install [GNOME Pomodoro from Ubuntu’s Universe repository](https://packages.ubuntu.com/noble/gnome-shell-pomodoro).

```sh
sudo apt install gnome-shell-pomodoro
```

Log out and back in, then open **Pomodoro** and start a session. If you already use GNOME Pomodoro, you can keep using it without installing Focus Timer.

#### Focus Timer

Install [Focus Timer](https://github.com/focustimerhq/FocusTimer) from Flathub or use a native installation.

```sh
flatpak install --user flathub io.github.focustimerhq.FocusTimer
```

Open **Focus Timer** and start a session. Daycat detects both Flatpak and native installations.

### Microsoft 365 and Outlook.com calendars (optional)

**Ubuntu 26.04 LTS (GNOME 50)** provides the [Microsoft 365 calendar backend](https://packages.ubuntu.com/resolute/amd64/evolution-ews-core/filelist) in a separate package. Install it if you use a Microsoft calendar, including when **Calendar** is already enabled but events are missing.

```sh
sudo apt install evolution-ews-core
```

1. Log out of GNOME and back in to restart the calendar services.
2. Open **Settings → Online Accounts → Microsoft 365**. Sign in or select your existing account and enable **Calendar**.
3. Open **GNOME Calendar** and select your Microsoft calendar. Once events appear there, they’ll also appear in Daycat.

**Ubuntu 24.04 LTS (GNOME 46)** does not provide `evolution-ews-core`. Microsoft 365 calendar sync in Online Accounts arrived in [GNOME 47](https://release.gnome.org/47/). Skip the command above on 24.04. Daycat can still display calendars already visible in GNOME Calendar.

## Window contexts guide

A context groups windows by calendar tag. `Research: Read paper` today and `Research: Write notes` tomorrow share the same windows. You can mark one browser window for **Research**, another for **Teaching**, and leave chat unmarked so it stays open all day.

### Turn contexts on

Choose [Level 1 or higher](#usage-levels) to mark windows and pick contexts. For automatic closing and reopening, enable **WindowKeep** in GNOME Extensions on **GNOME 50 Wayland**. On GNOME 50.1, choose fixed workspaces in **Settings → Multitasking**.

<details>
<summary>Install WindowKeep from the Daycat checkout</summary>

With Node.js installed, run these commands from the Daycat folder.

```sh
git submodule update --init external/windowkeep
make -C external/windowkeep pack
gnome-extensions install external/windowkeep/dist/windowkeep@rithakith.github.io.shell-extension.zip
```

If WindowKeep doesn’t appear in GNOME Extensions, save your work and sign out and back in once. Then enable it.

</details>

### Try two contexts

1. In GNOME Calendar, create `Research: Read paper` and `Teaching: Prepare class` as timed events today. Leave categories blank so Daycat uses the text before the colon. The first category takes priority if you set one. Tags ignore capitalization.
2. Open **🐈** and choose **Research**. At Levels 1–3, press **Super** to find the menu beside Search. At Level 4, look just left of **Activities** on the top bar. If Activities is hidden, look near the clock.
3. In the **Super** overview, hover over a window and click **+ 🐈 Research** beside **×**. Click the checkmark to remove the mark or use **▾** to share the window with Teaching. The menu includes tags from the last 30 days. These controls are the same at Levels 1–4.

| Choose a context | Mark a window or share it |
| --- | --- |
| ![The overview menu with Follow calendar selected and Teaching and Research available](docs/contexts/picker.png) | ![Add the window to Research beside the close button](docs/contexts/mark.png)<br>![The window belongs to Research. Check Teaching to share it.](docs/contexts/tags.png) |

**Save your work before switching.** Choose **Teaching** and mark a different window. With WindowKeep, Daycat closes marked windows that don’t belong to the new context and [reopens its saved windows](#supported-apps-for-context-saving). Shared and unmarked windows stay open.

### Reading the cats

The ruler controls below are available at **Levels 2–4**. At Level 1, use **Super → 🐈** to switch.

**The orange cat shows the time.** Here, **Follow calendar** has selected Teaching. Outside your displayed hours, the cat rests at the nearest end of the ruler.

![The orange cat tracks the current time on the active Teaching interval](docs/contexts/active.png)

**Hover to preview.** The label shows how many windows Daycat expects to close and reopen. Here, clicking Research would close one Teaching window and reopen one Research window.

![Research runs from 16:00 to 17:00. The preview says Close 1 · Reopen 1.](docs/contexts/preview.png)

**Click the Research interval to pin it.** The ghost cat sits on that interval. The orange cat fades and keeps moving. Clicking another Research interval moves the ghost and keeps the same windows.

![The ghost marks the pinned Research interval while the faded orange cat tracks time in Teaching](docs/contexts/pinned.png)

**Click either cat or the pinned interval to resume Follow calendar.** Hover over the faded cat to see its white outline and the context you’ll return to.

![The orange cat is outlined on hover. Clicking it will resume Teaching.](docs/contexts/resume.png)

When you pin a tag from the **🐈** menu, the ghost appears on the nearest matching interval visible today. If there’s no match or you choose **No context**, only the faded orange cat appears. Click it to resume the calendar.

**Shift-click** opens the agenda. Drag off a cat or interval before releasing to cancel a switch.

### How contexts work

Daycat remembers your choice across restarts and logins. Open the **🐈** menu to change it.

| Choice | What happens |
| --- | --- |
| **Follow calendar** | Daycat checks the current event at login and switches as tagged events start. Gaps leave windows alone. |
| **A pinned tag** | Daycat switches immediately, stays on that tag after the event ends and reopens its windows at login. |
| **No context** | Daycat closes marked windows it can relaunch and keeps them closed at login. Unmarked windows stay open. Calendar events won’t trigger a switch. |

At **Levels 1 and 2**, **Follow calendar** picks the tagged event that started most recently. For equal starts, the shorter event wins. When it ends, Daycat returns to the earlier event if it’s still running.

Choose **Level 0** to pause switching and hide the controls. Daycat leaves windows open and keeps your saved marks.

### Multiple contexts

At **Levels 3 and 4**, the orange cat follows **all** overlapping tagged events. You can also give one event several tags, as in `HomInd+DaycatDev: Review`. Leave its calendar category blank.

Open the **🐈** menu to see all active tags. Check a tag to add it. Unchecking a scheduled tag switches to a manual selection of the remaining tags, or **No context** if none remain.

| Level 3 · Super overview | Level 4 · Top bar |
| --- | --- |
| ![The overview menu following DaycatDev and HomInd together](docs/contexts/multiple.png) | ![The menu left of Activities with Research and Teaching active](docs/contexts/panel.png) |

**Ctrl-click** an interval to add a small kitty. Here, Writing and Planning stay open while the orange cat follows the calendar. Click a kitty to remove that pin, or click the orange cat to clear all pins. A regular interval click selects that event alone. A single manual context gets a full-size ghost and the orange cat fades.

![Two small kitties on Writing and Planning while the orange cat follows the current events](docs/contexts/kitties.png)

Windows stay open if any active tag matches. The quick-add button beside **×** uses the most recently added tag, or the latest starting event when following the calendar without pins.

### Closing windows at Level 4

For a window marked in an active context, **×** in the Super overview and **Alt+F4** ask before closing. If several active contexts share the window, choose which ones to update.

- **Don’t close** or **Esc** keeps the original window open with all its marks.
- **Remove window** requests a normal close and removes the selected marks once the app closes.
- **Close context** keeps the marks for your return. Windows shared with another active context stay open.

| One active context | Shared window |
| --- | --- |
| ![Close a Research window or cancel](docs/contexts/close.png) | ![Choose Research, Teaching or both before closing](docs/contexts/close-shared.png) |

For one active context, Daycat can remember your choice for that context or for all contexts. Use **Preferences → Remembered window close choices → Reset** to ask again.

An app’s own **×** or **Quit** can close the window before Daycat gets a say. Daycat keeps its saved marks and ignores remembered choices in this case. Press **Esc** to leave it closed or choose **Reopen window** when available. The [Level 4 guide](docs/levels/level-4.md) covers shared windows, calendar changes and remembered choices.

### Saving and restoring windows

- At Levels 1–3, closing a marked window keeps its saved assignments. With WindowKeep, choose **Undo** to reopen it now or return to its context later. To forget a window, uncheck its tags before closing it. Daycat warns if it has no saved layout.
- For a split view, tile two windows with **Super+←** and **Super+→**, adjust the divider and mark both. Daycat restores the workspace, position, size and split where possible. Ubuntu Tiling Assistant can reconnect compatible marked tiles on the same monitor and workspace.
- If a restore is incomplete, expand the notification to retry missing windows. **Report issue…** opens a GitHub draft with the affected app names for you to review.
- Daycat automatically saves your context choice and marked windows in [local snapshots](docs/window-state.md). These can contain file paths and browser URLs.

### Help Daycat restore more apps

Missing your favorite app? Contributions from you and your coding agent are welcome.

- Read the [specialization guide](extension/specializations/README.md) before adding a helper in `extension/specializations/`. See [Firefox](extension/specializations/firefox/) for an example.
- [`extension/`](extension/) — Connect capture and reopening in `windowState.js` and `windowLayouts.js`. Register the app’s [versioned save format](docs/window-state.md#compatibility-contract) in `windowProtocols.js`.
- [`tests/`](tests/) — Add a restore test with fictional paths and URLs. Run `make test` before opening a pull request.
