"""Read one regular window's URLs outside Shell. The request travels on stdin."""

import json
from pathlib import Path
import struct
import sys

# Python -I excludes the script directory as well as user packages.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from specializations.chromium import tabs as chromium
from specializations.firefox import tabs as firefox


def handle(request):
    reader = {'brave': chromium, 'chrome': chromium, 'firefox': firefox}[request['kind']]
    if request.get('op') != 'startup':
        return reader.capture(request)
    # Return only the launch decision. Do not send an unrelated window's
    # URLs to Shell. Order and intentional duplicate tabs are significant.
    tabs = reader.startup_tabs(request)
    if not tabs:
        return None
    return 'resume' if tabs == request['urls'] else 'separate'


if __name__ == '__main__':
    try:
        request = json.load(sys.stdin)
        state = handle(request)
    except (OSError, ValueError, IndexError, KeyError, TypeError, AttributeError, struct.error):
        state = None
    print(json.dumps(state))
