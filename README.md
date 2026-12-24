# Daycat 🐈

Daycat puts GNOME Calendar events on a transparent time ruler in Dash to Panel’s center box. Click a quarter hour to schedule an event or open your daily checklist. Tested with GNOME Shell 50, Calendar 50 and Dash to Panel 74 on 2880- and 3840-pixel-wide displays.

![Daycat and its daily checklist in a test session](docs/preview.png)

## Install or update on your desktop

Run this from a terminal in your GNOME session.

```sh
~/git/todo/restart.sh
```

The script tests and packages the current source, replaces the per-user Daycat installation and starts it on the real panel. It preserves saved tasks. Submit any text you are editing before restarting.

If GNOME hasn’t discovered Daycat yet, the script prints a **one-time registration command** and exits with status 2. To register the installed extension without signing out, follow these steps.

1. Press **Alt+F2**, type `lg`, and press **Enter**.
2. Paste the line printed by the script in the **Evaluator** tab of Looking Glass. Press **Enter** once.
3. Look for **Daycat registered**, then press **Esc**. You can check the result with `gnome-extensions info daycat@local`.

The command runs [register.js](scripts/register.js), which asks the GNOME extension manager to load and enable the local Daycat installation. It leaves GNOME’s developer security settings alone. Subsequent updates take only `./restart.sh`.

GNOME caches JavaScript modules for the lifetime of the session. The bundle keeps a small [entry point](scripts/loader.js) and puts the app and its relative imports in a directory named for that build. On each enable, the entry point reads the installed build ID and imports its code. Changes to the entry point itself or GNOME’s cached extension metadata can still require a new Shell session.

## Preview without touching your desktop

```sh
~/git/todo/symulate.sh
```

The **Mutter Development Kit** window runs a temporary GNOME Shell with Dash to Panel and the files from `extension/`. Save a source file to restart the preview automatically. The preview runs its own calendar service. Its events and checkmarks survive source reloads. Closing the window discards that temporary profile. Your desktop, calendars and installed extension are untouched.

This preview needs a GNOME Wayland desktop, PipeWire and Dash to Panel. On Ubuntu, the script uses the system Mutter development kit if available. Otherwise it downloads `mutter-dev-bin` through APT and extracts it into `build/devkit/` without sudo. Run `tail -f ~/git/todo/build/preview.log` to see GNOME diagnostics. A missing `/usr/libexec/mutter-devkit` warning is expected when the project copy starts.

## Using the ruler

![Daycat’s quarter-hour ruler](docs/ruler.png)

- Full-height lines start the hours from 07 to 21. Short ticks mark 15 and 45 minutes, and the longer middle tick marks 30 minutes. The cat moves every second and rests at the edges outside 07:00–22:00.
- Click any 15-minute span to select it. Choose **Start** and **End** in 15-minute steps, enter a title, then press **Enter** or **+**. The initial duration is 15 minutes. Click another quarter while typing to move the draft.
- Neon gradients mark timed events. Match a bar to the color strip under its time in the popup. Overlapping events stack on separate lines. Events that cross the ruler’s edges are clipped to fit, with their full times in the popup. All-day events stay in Calendar.
- Check an event off to turn its bar into lime and turquoise stripes. Colors and checkmarks are private to Daycat. They do not change your calendar colors or notify attendees.
- Use the date arrows to view another day. Its events replace today’s bars while the popup is open. The cat returns with today’s events when you close it or choose **Today**.

## GNOME Calendar

Daycat reads the visible, enabled calendars in Evolution Data Server, including recurring events. It subscribes to changes for the displayed day. New events go directly to the **default calendar** named in the popup. Choose a visible, writable default in GNOME Calendar if Daycat cannot add events. An online calendar syncs through your existing account.

Use the calendar icon in the header to open the date or the one on an event to open its details. The pencil and delete controls are available for standalone events created in Daycat. Edits and deletions affect the actual calendar. **Undo** restores the last deleted event while the notice is visible. Edit invitations, recurring series, and events created elsewhere in GNOME Calendar.

Earlier hourly notes appear as **Local** in the checklist. They stay private until you choose their calendar icon and save. This creates a calendar event with an initial duration of one hour, then removes the original local note. Only calendar events appear on the ruler.

## Position in Dash to Panel

Open **Dash to Panel Settings → Position → Order and Position on monitors**. Set **Center box** to visible and choose **Monitor Center**. Place **Date menu** on the right. Daycat measures the gap between your apps and status indicators. At 3840 logical pixels it leaves 10% of that gap on each side. The margins taper to 8 pixels at 2880 and shrink further when space is tight. With other indicators in the center box it stays within its own share of the centered area.

Alternatively, run `./scripts/center-panel.py` to preview compatible layouts and `./scripts/center-panel.py --apply` to center the ruler and move a centered clock to the right. Previous positions are saved in `~/.local/state/daycat/panel-positions.json` or the corresponding XDG state directory. Run `./scripts/center-panel.py --undo` to restore them. Restarting Daycat never rewrites the layout.

## Development and removal

The build uses Make, GJS, GLib, the GNOME Extensions CLI, unzip and Python 3 with PyGObject. Noto Color Emoji supplies the walking cat. Calendar access needs GNOME Calendar and Evolution Data Server. A separate Python process handles calendar operations so a slow server cannot block GNOME Shell.

If the system lacks the ECal, EDataServer and ICalGLib introspection bindings, the Ubuntu build downloads the matching packages with APT, extracts the typelibs into `build/` without sudo and includes them in the local bundle. Build on the target machine. Clear `build/calendar-deps/` after an incompatible system library upgrade.

- `make test` runs the timeline, storage and panel layout tests without changing your desktop settings.
- `make test-calendar` checks both directions of live calendar updates, recurring events, time zones, deletion and undo on a private session bus with a temporary local calendar.
- `make pack` produces `build/daycat@local.shell-extension.zip`.
- `make install` is a first-install option that schedules activation for the next login and refuses to overwrite an existing installation.
- To remove Daycat after it has loaded, run `gnome-extensions disable daycat@local` and `gnome-extensions uninstall daycat@local`. If you used automatic placement, restore the saved layout separately with `./scripts/center-panel.py --undo`.

Back up calendar events using your calendar provider. Local checkmarks and older notes stay in GSettings under `/org/gnome/shell/extensions/daycat/days/`. To back them up, run `dconf dump /org/gnome/shell/extensions/daycat/days/ > daycat-tasks.ini` in a private folder.
