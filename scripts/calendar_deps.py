"""Use the system EDS bindings, or extract Ubuntu's matching typelibs locally."""

from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / 'build/calendar-deps'
PACKAGES = {
    'Camel-1.2': 'gir1.2-camel-1.2',
    'ECal-2.0': 'gir1.2-ecal-2.0',
    'EDataServer-1.2': 'gir1.2-edataserver-1.2',
    'ICalGLib-3.0': 'gir1.2-ical-3.0',
}
CHECK = """
import gi
gi.require_version('ECal', '2.0')
gi.require_version('ICalGLib', '3.0')
from gi.repository import ECal, EDataServer, ICalGLib
assert ECal.Client and EDataServer.SourceRegistry and ICalGLib.Time
"""


def bindings():
    check = ['/usr/bin/python3', '-c', CHECK]
    if subprocess.run(check, stderr=subprocess.DEVNULL).returncode == 0:
        return None

    CACHE.mkdir(parents=True, exist_ok=True)
    directory = next(CACHE.glob('usr/lib/*/girepository-1.0'), None)
    if not directory or not all((directory / f'{name}.typelib').is_file() for name in PACKAGES):
        print('Getting Ubuntu calendar bindings in build/calendar-deps (no sudo).', file=sys.stderr)
        with tempfile.TemporaryDirectory(dir=CACHE) as tmp:
            subprocess.run(['apt-get', 'download', *PACKAGES.values()], cwd=tmp, check=True)
            for package in Path(tmp).glob('*.deb'):
                subprocess.run(['dpkg-deb', '--extract', package, CACHE], check=True)
        directory = next(CACHE.glob('usr/lib/*/girepository-1.0'))
    subprocess.run(check, env={'GI_TYPELIB_PATH': str(directory)}, check=True)
    return directory


if __name__ == '__main__':
    dest = ROOT / 'build/typelibs'
    path = bindings()
    if dest.exists():
        shutil.rmtree(dest)
    dest.mkdir(parents=True)
    if path:
        for lib in path.glob('*.typelib'):
            shutil.copyfile(lib, dest / lib.name)
