"""Run Daycat from source in the temporary session created by symulate.sh."""

import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'extension'
HOME = Path.home()
EXTENSIONS = HOME / '.local/share/gnome-shell/extensions'
UUID = 'daycat@local'
DASH = 'dash-to-panel@jderose9.github.com'


def configure(dash):
    shutil.copytree(dash, EXTENSIONS / DASH)
    major = subprocess.check_output(['gnome-shell', '--version'], text=True).split()[-1].split('.')[0]
    (EXTENSIONS.parent / f'update-check-{major}').touch()
    version = json.loads((dash / 'metadata.json').read_text())['version']
    left = ['showAppsButton', 'leftBox', 'taskbar']
    right = ['activitiesButton', 'dateMenu', 'rightBox', 'systemMenu', 'desktopButton']
    layout = [
        dict(element=name, visible=True, position=position)
        for group, position in [(left, 'stackedTL'), (['centerBox'], 'centerMonitor'), (right, 'stackedBR')]
        for name in group
    ]
    # GSettings' keyfile backend keeps preview tasks across Shell restarts.
    config = HOME / '.config/glib-2.0/settings'
    config.mkdir(parents=True, exist_ok=True)
    (config / 'keyfile').write_text(f"""[org/gnome/shell]
enabled-extensions=['{DASH}', '{UUID}']
welcome-dialog-last-shown-version=99

[org/gnome/desktop/background]
picture-options='none'
primary-color='#87caff'
color-shading-type='solid'

[org/gnome/shell/extensions/dash-to-panel]
extension-version={version}
hide-overview-on-startup=true
panel-positions='{{"0":"TOP"}}'
panel-sizes='{{"0":32}}'
panel-element-positions='{json.dumps({"0": layout})}'
trans-use-custom-bg=true
trans-use-custom-opacity=true
trans-panel-opacity=0.2
""")


def revision():
    return {p: p.stat().st_mtime_ns for p in SOURCE.rglob('*') if p.is_file()}


def stop(process):
    if process and process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def preview(devkit):
    snapshot = revision()
    target = EXTENSIONS / UUID
    if target.exists():
        shutil.rmtree(target)
    shutil.copytree(SOURCE, target)
    shutil.copytree(ROOT / 'build/typelibs', target / 'typelibs')
    subprocess.run(['glib-compile-schemas', '--strict', target / 'schemas'], check=True)
    shell = subprocess.Popen(['gnome-shell', '--wayland', '--no-x11', '--devkit' if devkit else '--nested',
                              '--wayland-display', 'daycat-preview'], stdout=sys.stderr)
    viewer = None
    try:
        # Mutter starts its own system helper. Start the project copy explicitly
        # on machines where the system helper isn't installed.
        if devkit and devkit != Path('/usr/libexec/mutter-devkit'):
            subprocess.run(['gdbus', 'wait', '--session', '--timeout=10',
                            'org.gnome.Mutter.Devkit'], check=True)
            viewer = subprocess.Popen([devkit], stdout=sys.stderr)

        while shell.poll() is None and (not viewer or viewer.poll() is None):
            time.sleep(0.5)
            if revision() != snapshot:
                print('Source changed. Restarting the preview…')
                return True
        if shell.poll() or (viewer and viewer.poll()):
            raise RuntimeError('The GNOME preview stopped unexpectedly')
        return False
    finally:
        stop(viewer)
        stop(shell)


def main():
    if HOME != Path(os.environ['XDG_RUNTIME_DIR']) or not HOME.name.startswith('daycat-preview.'):
        raise SystemExit('Use ./symulate.sh to create a private test session.')
    dash = Path(sys.argv[1])
    devkit = Path(sys.argv[2]) if sys.argv[2] else None
    configure(dash)
    while preview(devkit):
        time.sleep(0.25)


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    try:
        main()
    except KeyboardInterrupt:
        pass
    except Exception as error:
        print(f'{error}. See {ROOT}/build/preview.log')
        raise
