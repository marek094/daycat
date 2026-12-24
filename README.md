# Daycat 🐈

Daycat is a to-do list on a transparent time ruler in GNOME Shell 50. It uses Dash to Panel’s center box. It was tested with Dash to Panel 74 on 2880- and 3840-pixel-wide displays.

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

The **Mutter Development Kit** window runs a temporary GNOME Shell with Dash to Panel and the files from `extension/`. Save a source file to restart the preview automatically. The test checklist survives these restarts. Closing the window discards the temporary profile. Your installed extension, real tasks and desktop layout are untouched.

This preview needs a GNOME Wayland desktop, PipeWire and Dash to Panel. On Ubuntu, the script uses the system Mutter development kit if available. Otherwise it downloads `mutter-dev-bin` through APT and extracts it into `build/devkit/` without sudo. Run `tail -f ~/git/todo/build/preview.log` to see GNOME diagnostics. A missing `/usr/libexec/mutter-devkit` warning is expected when the project copy starts.

## Using the ruler

- Full-height lines start the hours from 07 to 21. Short ticks mark 15 and 45 minutes, and the middle tick marks 30 minutes. The cat’s center tracks local time to the second across the whole ruler. It rests at the first line before 07:00 and at the far end after 21:59.
- A gold mark on an hour line means you have pending tasks. A mint mark means all tasks for that hour are complete. The ruler always represents today.
- Click anywhere within an hour, type a task, and press **Enter**. The popup shows the entire day in time order. Click another hour to jump to it.
- Use the arrows beside the time to change the hour. The arrows beside the date let you plan other days or revisit earlier ones. **Today** brings you back.
- Click a checkbox to complete or reopen a task. The pencil lets you change its text and hour. Click the checkmark or press **Enter** to save. The delete button offers **Undo** until the next change, date switch or menu close.

## Position in Dash to Panel

Open **Dash to Panel Settings → Position → Order and Position on monitors**. Set **Center box** to visible and choose **Monitor Center**. Place **Date menu** on the right. Other extensions in the center box will move with Daycat.

Alternatively, run `./scripts/center-panel.py` to preview compatible layouts and `./scripts/center-panel.py --apply` to center the ruler and move a centered clock to the right. Previous positions are saved in `~/.local/state/daycat/panel-positions.json` or the corresponding XDG state directory. Run `./scripts/center-panel.py --undo` to restore them. Restarting Daycat never rewrites the layout.

## Development and removal

The build uses Make, GJS, GLib, the GNOME Extensions CLI, unzip and Python 3 with PyGObject. Noto Color Emoji supplies the walking cat.

- `make test` runs the timeline, storage and panel layout tests without changing your desktop settings.
- `make pack` produces `build/daycat@local.shell-extension.zip`.
- `make install` is a first-install option that schedules activation for the next login and refuses to overwrite an existing installation.
- To remove Daycat after it has loaded, run `gnome-extensions disable daycat@local` and `gnome-extensions uninstall daycat@local`. If you used automatic placement, restore the saved layout separately with `./scripts/center-panel.py --undo`.

Tasks stay in your local GSettings database, one key per date under `/org/gnome/shell/extensions/daycat/days/`. To back them up, run `dconf dump /org/gnome/shell/extensions/daycat/days/ > daycat-tasks.ini` in a private folder.
