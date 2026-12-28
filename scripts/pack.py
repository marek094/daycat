"""Keep GNOME's entry point stable and give changed JS modules new import URLs."""

from hashlib import sha256
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1]
src = root / 'extension'
modules = {path.name: path.read_bytes() for path in sorted(src.glob('*.js'))}
digest = sha256()
for name, data in modules.items():
    digest.update(name.encode() + b'\0' + data + b'\0')
revision = digest.hexdigest()[:16]

bundle = root / 'build/daycat@local.shell-extension.zip'
with ZipFile(bundle, 'w', compression=ZIP_DEFLATED) as archive:
    for name in ['metadata.json', 'stylesheet.css', 'calendar.py', 'pomodoro.py']:
        archive.write(src / name, name)
    for helper in sorted((src / 'specializations').rglob('*.py')):
        archive.write(helper, helper.relative_to(src))
    for typelib in (root / 'build/typelibs').glob('*.typelib'):
        archive.write(typelib, f'typelibs/{typelib.name}')
    for schema in (src / 'schemas').glob('*.gschema.xml'):
        archive.write(schema, schema.relative_to(src))
    archive.write(root / 'scripts/loader.js', 'extension.js')
    # Preferences share the ruler's palette and time helpers in this revision.
    archive.writestr('prefs.js', f"export {{default}} from './app/{revision}/prefs.js';\n")
    archive.writestr('revision', revision)
    for name, data in modules.items():
        archive.writestr(f'app/{revision}/{name}', data)
