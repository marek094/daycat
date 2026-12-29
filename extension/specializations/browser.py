"""Read one regular window's URLs outside Shell. The request travels on stdin."""

import json
from pathlib import Path
import struct
import sys

# Python -I excludes the script directory as well as user packages.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from specializations.chromium import tabs as chromium
from specializations.firefox import tabs as firefox


if __name__ == '__main__':
    try:
        request = json.load(sys.stdin)
        reader = {'brave': chromium, 'chrome': chromium, 'firefox': firefox}[request['kind']]
        state = reader.capture(request)
    except (OSError, ValueError, IndexError, KeyError, TypeError, struct.error):
        state = None
    print(json.dumps(state))
