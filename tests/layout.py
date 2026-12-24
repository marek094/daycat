"""Exercise the position helper on in-memory layouts only."""

import copy
from pathlib import Path
import runpy

adjust = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts/center-panel.py'))['adjust']


def layout(clock):
    return [
        dict(element='taskbar', visible=True, position='stackedTL'),
        dict(element='centerBox', visible=True, position='stackedBR'),
        dict(element='dateMenu', visible=True, position=clock),
        dict(element='rightBox', visible=True, position='stackedBR'),
    ]


layouts = {'external': layout('stackedBR'), 'internal': layout('centerMonitor')}
original = copy.deepcopy(layouts)
saved = adjust(layouts)
assert saved == {'external': {'centerBox': 'stackedBR'},
                 'internal': {'centerBox': 'stackedBR', 'dateMenu': 'centerMonitor'}}
assert layouts['external'][1]['position'] == 'centerMonitor'
assert layouts['internal'][2]['position'] == 'stackedBR'
assert not adjust(layouts)
adjust(layouts, saved)
assert layouts == original

saved = adjust(layouts)
layouts['internal'][1]['position'] = 'stackedTL'
layouts['external'][3]['visible'] = False
adjust(layouts, saved)
assert layouts['internal'][1]['position'] == 'stackedTL'
assert not layouts['external'][3]['visible']

layouts['internal'][1]['visible'] = False
layouts['external'][0]['position'] = 'centerMonitor'
before = copy.deepcopy(layouts)
assert not adjust(layouts)
assert layouts == before
print('Panel layout tests passed')
