#!/usr/bin/env bash
# Preview source changes in a temporary GNOME Shell with Dash to Panel.
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
dash=dash-to-panel@jderose9.github.com
if (( $# )) && [[ $# != 1 || $1 != --windowkeep ]]; then
    echo 'Usage: ./symulate.sh [--windowkeep]'
    echo 'Preview Daycat in a private GNOME window. Save changes to reload.'
    echo '  --windowkeep  Include WindowKeep and a test app on GNOME 50.'
    [[ $1 == --help || $1 == -h ]] && exit 0
    exit 2
fi

: "${XDG_RUNTIME_DIR:?Run this from a Wayland desktop}"
display=${WAYLAND_DISPLAY:?Run this from a Wayland desktop}
[[ $display == /* ]] || display=$XDG_RUNTIME_DIR/$display
dash_dir="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$dash"
[[ -d $dash_dir ]] || dash_dir="/usr/share/gnome-shell/extensions/$dash"
[[ -d $dash_dir ]] || { echo 'Dash to Panel is required for the preview.' >&2; exit 1; }

if [[ ${1:-} == --windowkeep ]]; then
    [[ $(gnome-shell --version) == *' 50.'* ]] || { echo 'WindowKeep requires GNOME Shell 50.' >&2; exit 1; }
    if [[ ! -f external/windowkeep/Makefile ]]; then
        echo 'Run git submodule update --init external/windowkeep first.' >&2
        exit 1
    fi
    if ! command -v node >/dev/null; then
        echo 'WindowKeep needs Node.js for its build checks. On Ubuntu run sudo apt install nodejs.' >&2
        exit 1
    fi
    make --silent -C external/windowkeep pack
    echo 'In the preview, open WindowKeep Test from the panel and save a layout with WindowKeep.'
fi

# Prefer the system helper. On Ubuntu extract only the devkit into build/.
kit=/usr/libexec/mutter-devkit
if ! gnome-shell --help | grep -q -- '--devkit'; then
    # GNOME 46 includes the nested compositor in Shell itself.
    kit=''
elif [[ ! -x $kit ]]; then
    kit=$PWD/build/devkit/usr/libexec/mutter-devkit
    if [[ ! -x $kit ]]; then
        echo 'Fetching Ubuntu’s mutter-dev-bin into build/devkit (no sudo).'
        mkdir -p build/devkit
        (cd build/devkit && apt-get download mutter-dev-bin &&
            dpkg-deb --extract mutter-dev-bin_*.deb .)
    fi
fi

make --silent calendar-deps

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
    dbus-run-session -- python3 -u scripts/preview.py "$dash_dir" "$kit" "$@" 2>build/preview.log
