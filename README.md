# Daycat 🐈

Daycat puts an hourly to-do list in the center box of the GNOME top bar. It runs inside GNOME Shell 50 and uses Dash to Panel’s existing placement controls. It has been tested with Dash to Panel 74 on 2880- and 3840-pixel-wide displays.

![Daycat in an isolated GNOME Shell session with sample tasks](docs/preview.png)

## Using Daycat

- Click any box, type a task, and press **Enter**. The popup shows the whole day in time order. Click another hour to jump to it.
- Use the arrows beside the time to change the hour. The arrows beside the date let you plan other days or revisit earlier ones. **Today** brings you back.
- Click a checkbox to complete or reopen a task. The pencil lets you change its text and hour. Click the checkmark or press **Enter** to save. The delete button offers **Undo** until the next change, date switch or menu close.
- A gold underline means an hour has something left to do. A mint underline means everything in that hour is complete. The strip always represents today.
- The cat follows the local clock, moving left to right through 15 one-hour boxes. The last box covers 21:00 through 21:59. The cat rests at the first box before 07:00 and the last after 21:59. A new local day starts a fresh list.

## Test changes without signing out

Run this in a terminal on your GNOME Wayland desktop.

```sh
~/git/todo/restart.sh
```

The **Mutter Development Kit** window runs a separate GNOME Shell with Dash to Panel and the files from `extension/`. Save a source file to restart the preview automatically, including JavaScript changes. Maximize the window to see the wide layout. The test checklist survives these restarts. Closing the window ends the session and discards its temporary profile. Your installed extension, real tasks and desktop layout are untouched.

On Ubuntu, the script uses the system Mutter development kit if available. Otherwise it downloads `mutter-dev-bin` through APT and extracts it into `build/devkit/` without sudo. Run `tail -f ~/git/todo/build/preview.log` to see GNOME diagnostics. A missing `/usr/libexec/mutter-devkit` warning is expected when the project copy starts.

To cycle the already installed extension on your actual panel, run `~/git/todo/restart.sh --live`. This also starts it if disabled. GNOME must have discovered it first and may reuse its cached JavaScript. Use the default preview for testing edits.

## Install from source

On a GNOME Shell 50 desktop with Dash to Panel enabled, run the following from the project directory. The build uses Make, GJS, GLib, the GNOME Extensions CLI, unzip and Python 3 with PyGObject. Noto Color Emoji supplies the walking cat.

```sh
make install
./scripts/center-panel.py
```

The first command tests, packages and installs Daycat for the current user, then adds it to the enabled extensions for the next login. It will refuse to overwrite an existing installation. The second command previews the layout changes.

To center the strip automatically, run `./scripts/center-panel.py --apply`. It sets the visible center box to **Monitor Center** in compatible saved layouts, moving a centered clock to the right if necessary. It saves the previous positions in `~/.local/state/daycat/panel-positions.json` or the corresponding XDG state directory. Run `./scripts/center-panel.py --undo` to restore them. Daycat itself never rewrites the layout.

For manual placement, open **Dash to Panel Settings → Position → Order and Position on monitors**. Set **Center box** to visible and choose **Monitor Center**. Place **Date menu** on the right. Other extensions in the center box will move with Daycat.

**Sign out of GNOME and sign back in once** so the shell discovers the new local extension. You can then check its state with `gnome-extensions info daycat@local`.

## Development and removal

- `make test` runs the timeline, storage and panel layout tests without changing your desktop settings.
- `make pack` produces `build/daycat@local.shell-extension.zip`. To replace a previous Daycat build, run `gnome-extensions install --force build/daycat@local.shell-extension.zip` and sign out and back in.
- To remove Daycat after it has loaded, run `gnome-extensions disable daycat@local` and `gnome-extensions uninstall daycat@local`. If you used automatic placement, restore the saved layout separately with `./scripts/center-panel.py --undo`.

Tasks stay in your local GSettings database, one key per date under `/org/gnome/shell/extensions/daycat/days/`. Disabling Daycat preserves your lists. To back them up, run `dconf dump /org/gnome/shell/extensions/daycat/days/ > daycat-tasks.ini` in a private folder.
