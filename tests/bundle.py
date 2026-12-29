"""Verify the revisioned JS, Python helpers and optional GNOME installation."""

from pathlib import Path
import sys
from zipfile import ZipFile


def check(path, data):
    if not path.is_file() or path.read_bytes() != data:
        raise SystemExit(f'Missing or outdated Daycat file: {path}')


with ZipFile(sys.argv[1]) as bundle:
    if len(sys.argv) > 2:
        installed = Path(sys.argv[2])
        for name in bundle.namelist():
            check(installed / name, bundle.read(name))
        if not (installed / 'schemas/gschemas.compiled').is_file():
            raise SystemExit('Installed Daycat schemas are missing.')
    else:
        source = Path('extension')
        revision = bundle.read('revision').decode()
        if f'app/{revision}/prefs.js' not in bundle.read('prefs.js').decode():
            raise SystemExit('Daycat preferences point to the wrong revision.')
        for path in source.glob('*.js'):
            check(path, bundle.read(f'app/{revision}/{path.name}'))
        for path in source.rglob('*.py'):
            check(path, bundle.read(path.relative_to(source).as_posix()))
        if damaged := bundle.testzip():
            raise SystemExit(f'Damaged file in Daycat package: {damaged}')
