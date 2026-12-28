#!/usr/bin/env bash
# Build the working tree and reinstall Daycat in the user's running GNOME Shell.
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
uuid=daycat@local
bundle=build/$uuid.shell-extension.zip
installed=${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$uuid

case "${1:-}" in
    ''|--live) ;;
    -h|--help)
        echo 'Usage: ./restart.sh'
        echo 'Test, reinstall and activate the current Daycat source on the real panel.'
        echo 'For a separate preview run ./symulate.sh.'
        exit 0 ;;
    *) echo 'Usage: ./restart.sh' >&2; exit 2 ;;
esac

extensions=$(gnome-extensions list) || {
    echo 'Run this from a terminal in your GNOME desktop session.' >&2
    exit 1
}
if [[ $(gsettings get org.gnome.shell disable-user-extensions) == true ]]; then
    echo 'Turn on user extensions in GNOME Extensions first.' >&2
    exit 1
fi

echo 'Building and testing Daycat…'
mkdir -p build
if ! make --silent test >build/test.log 2>&1; then
    cat build/test.log >&2
    exit 1
fi
revision=$(unzip -p "$bundle" revision)

# Only interrupt the running copy once the new bundle has passed its tests.
if gnome-extensions list --active | grep -Fxq "$uuid"; then
    trap 'gnome-extensions enable "$uuid" || true' EXIT
    gnome-extensions disable "$uuid"
    for ((i=0; i<50; i++)); do
        if gnome-extensions list --inactive | grep -Fxq "$uuid"; then break; fi
        sleep 0.1
    done
    if ! gnome-extensions list --inactive | grep -Fxq "$uuid"; then
        echo 'Daycat did not stop. Installation cancelled.' >&2
        exit 1
    fi
fi

gnome-extensions install --force "$bundle"
if [[ $(cat "$installed/revision") != "$revision" || ! -f $installed/calendar.py || ! -f $installed/pomodoro.py ||
      ! -f $installed/specializations/browser.py || ! -f $installed/specializations/browser_data.py ||
      ! -f $installed/specializations/chromium/tabs.py || ! -f $installed/specializations/firefox/tabs.py ||
      ! -f $installed/specializations/brave/close.py ||
      ! -f $installed/prefs.js || ! -f $installed/app/$revision/prefs.js ||
      ! -f $installed/app/$revision/extension.js ||
      ! -f $installed/schemas/gschemas.compiled ]]; then
    echo 'Could not verify the installed Daycat files.' >&2
    exit 1
fi
echo "Installed Daycat build $revision."

if ! grep -Fxq "$uuid" <<< "$extensions"; then
    # GNOME Shell has no session-bus method for discovering a new local UUID.
    # Register it once via the user's own Looking Glass developer console.
    uri=$(python3 -c 'from pathlib import Path; print(Path("scripts/register.js").resolve().as_uri())')
    echo 'This session has not discovered Daycat yet. No sign-out is needed.'
    echo 'Press Alt+F2, type lg and press Enter. Paste this into the Evaluator and press Enter.'
    echo
    echo "(await import('$uri')).register()"
    echo
    echo 'Press Esc to close Looking Glass. Later installs only need ./restart.sh.'
    exit 2
fi

gnome-extensions enable "$uuid"
trap - EXIT
for ((i=0; i<50; i++)); do
    if gnome-extensions list --active | grep -Fxq "$uuid"; then
        echo 'Daycat is active on your panel.'
        exit 0
    fi
    sleep 0.1
done
gnome-extensions info "$uuid" >&2
echo 'The files were installed, but Daycat did not become active.' >&2
exit 1
