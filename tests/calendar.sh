#!/usr/bin/env bash
# Never let test clients discover the user's accounts, bus or calendars.
set -euo pipefail

profile=$(mktemp -d /tmp/daycat-calendar.XXXXXXXX)
trap 'rm -rf --one-file-system -- "$profile"' EXIT
env -i HOME="$profile" XDG_RUNTIME_DIR="$profile" PATH=/usr/bin:/bin \
    USER="$(id -un)" LANG=C.UTF-8 TZ=Europe/Brussels GIO_USE_VFS=local \
    GI_TYPELIB_PATH="$PWD/build/typelibs" dbus-run-session -- /usr/bin/python3 tests/events.py
