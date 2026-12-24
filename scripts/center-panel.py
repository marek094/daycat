#!/usr/bin/python3
"""Preview or adjust the Dash to Panel layout for Daycat."""

import argparse
import json
from pathlib import Path

from gi.repository import Gio, GLib


KEY = "panel-element-positions"
TARGET = {"centerBox": "centerMonitor", "dateMenu": "stackedBR"}
POSITIONS = ("stackedTL", "stackedBR", "centered", "centerMonitor")
ELEMENTS = ("showAppsButton", "activitiesButton", "taskbar", "leftBox", "centerBox",
            "dateMenu", "rightBox", "systemMenu", "desktopButton")
BACKUP = Path(GLib.get_user_state_dir()) / "daycat" / "panel-positions.json"


def panel_settings():
    source = Gio.SettingsSchemaSource.get_default()
    for root in [GLib.get_user_data_dir(), *GLib.get_system_data_dirs()]:
        directory = Path(root) / "gnome-shell/extensions/dash-to-panel@jderose9.github.com/schemas"
        if (directory / "gschemas.compiled").is_file():
            source = Gio.SettingsSchemaSource.new_from_directory(str(directory), source, False)
            break
    schema = source.lookup("org.gnome.shell.extensions.dash-to-panel", True)
    if not schema or not schema.has_key(KEY):
        raise SystemExit("Cannot find Dash to Panel's layout settings.")
    return Gio.Settings.new_full(schema, None, None)


def compatible(rows):
    """Require a visible center box between left and right groups."""
    after_center = False
    for name, row in rows.items():
        if name not in ELEMENTS or not isinstance(row.get("visible"), bool):
            return False
        pos = row.get("position")
        if pos not in POSITIONS:
            return False
        if not row["visible"]:
            continue
        if name == "centerBox":
            after_center = True
        elif after_center and name == "dateMenu" and pos in ("centered", "centerMonitor"):
            continue
        elif pos != ("stackedBR" if after_center else "stackedTL"):
            return False
    return after_center


def adjust(layouts, saved=None):
    """Change positions in memory and return only the previous values."""
    changes = {}
    for monitor, layout in layouts.items():
        if not isinstance(layout, list) or not all(
            isinstance(row, dict) and isinstance(row.get("element"), str) for row in layout
        ):
            continue
        rows = {row["element"]: row for row in layout}
        if len(rows) != len(layout) or (saved is None and not compatible(rows)):
            print(f"{monitor} skipped (hidden center box or incompatible layout)")
            continue

        for name, target in TARGET.items():
            row = rows.get(name, {})
            old = row.get("position")
            if saved is not None:
                # Preserve subsequent edits, including changes to the same element.
                if old != target:
                    continue
                target = saved.get(monitor, {}).get(name, old)
            elif not row.get("visible"):
                continue
            if old != target:
                print(f"{monitor}  {name}  {old} → {target}")
                changes.setdefault(monitor, {})[name] = old
                row["position"] = target
    return changes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--apply", action="store_true", help="back up and apply the positions")
    mode.add_argument("--undo", action="store_true", help="restore positions still set by Daycat")
    args = parser.parse_args()

    settings = panel_settings()
    original = settings.get_string(KEY)
    layouts = json.loads(original)
    if not isinstance(layouts, dict):
        raise SystemExit("Unknown Dash to Panel layout format.")
    saved = None
    if args.undo:
        if not BACKUP.is_file():
            raise SystemExit("No Daycat panel backup to restore.")
        saved = json.loads(BACKUP.read_text())
        if not isinstance(saved, dict) or not all(
            isinstance(group, dict) and all(k in TARGET and v in POSITIONS for k, v in group.items())
            for group in saved.values()
        ):
            raise SystemExit("Invalid Daycat panel backup.")

    changes = adjust(layouts, saved)
    if not changes:
        print("No positions to change.")
    elif not args.apply and not args.undo:
        print("Preview only. Run with --apply to save these changes.")
    else:
        if settings.get_string(KEY) != original:
            raise SystemExit("Layout changed during setup. Please try again.")
        if args.apply:
            BACKUP.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            if BACKUP.exists():
                raise SystemExit("An earlier backup exists. Run --undo first.")
            with BACKUP.open("x") as file:
                json.dump(changes, file)
            print(f"Saved original positions to {BACKUP}")
        updated = json.dumps(layouts, separators=(",", ":"))
        if not settings.set_string(KEY, updated):
            raise SystemExit("Could not write Dash to Panel settings.")
        Gio.Settings.sync()
        if settings.get_string(KEY) != updated:
            raise SystemExit("Could not verify the new panel settings.")
    if args.undo:
        BACKUP.unlink()


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, GLib.Error) as error:
        raise SystemExit(str(error))
