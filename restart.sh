#!/usr/bin/env bash
# Launch a development copy, or cycle the installed extension with --live.
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
uuid=daycat@local
dash=dash-to-panel@jderose9.github.com

case "${1:-}" in
    --live)
        extensions=$(gnome-extensions list) || {
            echo 'Run this from a terminal in your GNOME session.' >&2
            exit 1
        }
        if ! grep -Fxq "$uuid" <<< "$extensions"; then
            echo 'This GNOME session has not discovered Daycat yet. Run ./restart.sh to test the source now.' >&2
            exit 1
        fi
        if [[ $(gsettings get org.gnome.shell disable-user-extensions) == true ]]; then
            echo 'GNOME user extensions are disabled. Turn them on in Extensions first.' >&2
            exit 1
        fi
        if gnome-extensions list --active | grep -Fxq "$uuid"; then
            gnome-extensions disable "$uuid"
            for ((i=0; i<30; i++)); do
                if gnome-extensions list --inactive | grep -Fxq "$uuid"; then break; fi
                sleep 0.1
            done
        fi
        gnome-extensions enable "$uuid"
        for ((i=0; i<30; i++)); do
            if gnome-extensions list --active | grep -Fxq "$uuid"; then
                echo 'Installed Daycat is active.'
                exit 0
            fi
            sleep 0.1
        done
        gnome-extensions info "$uuid" >&2
        exit 1
        ;;
    --help|-h)
        echo 'Usage: ./restart.sh [--live]'
        echo '  Default   Preview local source in a separate GNOME window. Save edits to reload.'
        echo '  --live    Start or restart the installed extension using GNOME’s cached code.'
        exit 0
        ;;
    '') ;;
    *) echo 'Usage: ./restart.sh [--live]' >&2; exit 2 ;;
esac

: "${XDG_RUNTIME_DIR:?Run this from a Wayland desktop}"
display=${WAYLAND_DISPLAY:?Run this from a Wayland desktop}
[[ $display == /* ]] || display=$XDG_RUNTIME_DIR/$display
dash_dir="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$dash"
[[ -d $dash_dir ]] || dash_dir="/usr/share/gnome-shell/extensions/$dash"
[[ -d $dash_dir ]] || { echo 'Dash to Panel is required for the preview.' >&2; exit 1; }

# Prefer the system helper. On Ubuntu extract only the devkit into build/.
kit=/usr/libexec/mutter-devkit
if [[ ! -x $kit ]]; then
    kit=$PWD/build/devkit/usr/libexec/mutter-devkit
    if [[ ! -x $kit ]]; then
        echo 'Fetching Ubuntu’s mutter-dev-bin into build/devkit (no sudo).'
        mkdir -p build/devkit
        (cd build/devkit && apt-get download mutter-dev-bin &&
            dpkg-deb --extract mutter-dev-bin_*.deb .)
    fi
fi

# Isolate the settings and session bus before any GNOME services start.
profile=$(mktemp -d /tmp/daycat-preview.XXXXXXXX)
cleanup_preview() {
    # Give the private document portal time to unmount after its bus exits.
    for ((i=0; i<30; i++)); do
        mountpoint -q "$profile/doc" || break
        sleep 0.1
    done
    rm -rf --one-file-system -- "$profile"
}
trap cleanup_preview EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
echo 'Daycat preview • Save a file under extension/ to restart. Close the window to stop.'
echo "GNOME log: $PWD/build/preview.log"
mkdir -p build
env -i HOME="$profile" USER="$(id -un)" PATH=/usr/bin:/bin LANG="${LANG:-C.UTF-8}" \
    XDG_RUNTIME_DIR="$profile" XDG_SESSION_TYPE=wayland XDG_CURRENT_DESKTOP=GNOME \
    WAYLAND_DISPLAY="$display" PIPEWIRE_RUNTIME_DIR="${PIPEWIRE_RUNTIME_DIR:-$XDG_RUNTIME_DIR}" \
    GSETTINGS_BACKEND=keyfile GIO_USE_VFS=local \
    dbus-run-session -- python3 -u scripts/preview.py "$dash_dir" "$kit" 2>build/preview.log
