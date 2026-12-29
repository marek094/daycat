# Daycat 🐈

A daily timeline for the GNOME Shell top bar.

![Daycat’s timeline in the GNOME top panel](docs/preview.png)

## Features

- A cat tracks your chosen hours (default 07:00–22:00).
- Click a time to schedule in 15-minute steps or type exact times (`09:07` or `0907`).
- Place five-minute ticks at the top or bottom under **⚙ → Tick position**.
- GNOME Calendar events sync live and stack when they overlap. A same-day restart shows the last ruler while Calendar loads.
- Match colors by calendar category or title prefix (`Sport: Tennis`, `Sport: Run`).
- Hover a tagged interval to preview how many windows would close or reopen. Click to switch contexts. Click the ghost cat to resume **Follow calendar**.
- Press **Super** and use **🐈** beside Search to pick a context, **No context** or **Follow calendar**. The background matches the active tag.
- Hover a window and click **🐈** beside **×** to mark it. Use **▾** for multiple tags from the last 30 days.
- With WindowKeep, reopen marked windows at login and when a tagged event starts. [Context guide](#window-contexts-guide) · [Supported apps](#supported-apps-for-context-saving)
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

Daycat passes saved URLs as launch arguments. Recent tab changes may be missing until the browser saves its session. Firefox requires `liblz4-1`.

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

A context groups the windows you use for one activity. Keep a PDF and browser tabs together for **Research**, switch to **Teaching** for a class, then return to your reading without reopening each document. Leave chat unmarked so it stays open all day.

**Keep a split view.** Tile two windows with **Super+←** and **Super+→**, adjust the divider and mark both for the same context. Daycat remembers the split. With Ubuntu Tiling Assistant and tile groups enabled, the windows resize together again on return.

### Turn contexts on

1. Click the Daycat ruler, open **⚙ Daycat preferences** and turn on **Window contexts**. It’s on by default.
2. To close and reopen windows automatically, enable **WindowKeep** in GNOME Extensions on **GNOME 50 Wayland**. On GNOME 50.1, choose fixed workspaces in **Settings → Multitasking**. You can still mark windows and pick contexts without WindowKeep.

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

1. In GNOME Calendar, create two timed events for today named `Research: Read paper` and `Teaching: Prepare class`. Leave categories blank so Daycat uses the text before the colon. If an event has categories, the first one takes priority.
2. Open a local PDF and a browser window. Press **Super**, click **🐈** beside Search and choose **Research**. The overview takes on the tag’s color.
3. Hover over the PDF window and click **🐈 Research** beside **×**. Repeat for the browser window. Use **▾** to share a window across contexts. The menu includes tags from the last 30 days.
4. **Save your work.** Choose **Teaching** from **Super → 🐈**. With WindowKeep enabled, Daycat closes windows marked only for Research. Shared and unmarked windows stay open. Choose **Research** again to [restore your windows](#supported-apps-for-context-saving).

### How contexts work

- **On the ruler**, click a highlighted bar to pin its tag. The ghost cat marks that interval while the dimmer cat keeps time. Click the same bar again to resume **Follow calendar**. Drag off the bar or cat before releasing to cancel. **Shift-click** opens the agenda instead.
- **Repeated tags** share one set of marked windows across days. Pick a tag in the overview to place the ghost on its nearest visible interval today. If none matches, only the orange cat fades. Click it to resume **Follow calendar**.
- **Login** restores your last choice. A pinned tag reopens its windows immediately. **No context** keeps marked windows closed. **Follow calendar** checks which event is active now.
- **Switching** keeps shared and unmarked windows open. Calendar gaps leave open windows alone. Choose **Follow calendar** to resume automatic switching.
- **Incomplete restore** — Expand the notification to retry missing windows or choose **Report issue…** to open a GitHub draft with the affected app names. You review and submit it.
- **Closing a window yourself** removes its active mark. Other marks survive. Context switches, logout, reboot and power-off preserve marks.
- **Tiling** restores the split, size and position where possible. Tiling Assistant can also reconnect compatible marked tiles on the same workspace and monitor.
- **No context** closes eligible marked windows. Turn off **⚙ → Window contexts** to pause switching and hide the controls.

Daycat saves automatically. **Save marked windows** creates a separate WindowKeep layout. For older saves, use **Super → 🐈 → Recover earlier session**. [Local snapshots](docs/window-state.md) may contain file paths and browser URLs.

### Help Daycat restore more apps

Missing your favorite app? Contributions from you and your coding agent are welcome.

- Read the [specialization guide](extension/specializations/README.md) before adding a helper in `extension/specializations/`. See [Firefox](extension/specializations/firefox/) for an example.
- [`extension/`](extension/) — Connect capture and reopening in `windowState.js` and `windowLayouts.js`. Register the app’s [versioned save format](docs/window-state.md#compatibility-contract) in `windowProtocols.js`.
- [`tests/`](tests/) — Add a restore test with fictional paths and URLs. Run `make test` before opening a pull request.
