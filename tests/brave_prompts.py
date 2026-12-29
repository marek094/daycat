"""Exercise the prompt handshake without connecting to a real desktop."""

from types import SimpleNamespace
from unittest.mock import patch

from specializations.brave import close


class Node:
    def __init__(self, kind, *items, role=None, name='', states=(), **attrs):
        self.attrs = {'class': kind, **attrs}
        self.items = list(items)
        self.role = role
        self.name = name
        self.states = set(states)
        self.presses = []

    def get_child_count(self):
        return len(self.items)

    def get_child_at_index(self, index):
        return self.items[index]

    def get_role(self):
        return self.role

    def get_attributes(self):
        return self.attrs

    def get_name(self):
        return self.name

    def get_state_set(self):
        return SimpleNamespace(contains=self.states.__contains__)

    def get_process_id(self):
        return 101

    def get_extents(self, _coord):
        return SimpleNamespace(width=800, height=600)

    def clear_cache(self):
        pass

    clear_cache_single = clear_cache

    def do_action(self, index):
        self.presses.append(index)


target = dict(pid=101, title='Target', size=[800, 600])
glib = SimpleNamespace(MainContext=SimpleNamespace(
    default=lambda: SimpleNamespace(iteration=lambda _: False)))


def simulate(case):
    checkbox = Node('DontAskAgainCheckbox', role='check')
    cancel = Node('MdTextButton', role='button', posinset='1')
    button = Node('MdTextButton', role='button', name='Tout fermer', posinset='2',
                  states=('enabled', 'default'))
    view = Node('WindowClosingConfirmDialogView', checkbox)
    row = Node('DialogClientView::ButtonRowContainer', cancel, button)
    client = Node('DialogClientView', view, row)
    dialog = Node('RootView', Node('NonClientView', Node('BubbleFrameView', client)), role='dialog')
    frame = Node('BraveBrowserRootView', role='frame', name='Target')
    other = Node('BraveBrowserRootView', dialog, role='frame', name='Other')
    desktop = Node('desktop', Node('app', frame, other))
    api = SimpleNamespace(
        get_desktop=lambda _: desktop, CoordType=SimpleNamespace(SCREEN=0),
        Role=SimpleNamespace(FRAME='frame', DIALOG='dialog', CHECK_BOX='check', PUSH_BUTTON='button'),
        StateType=SimpleNamespace(CHECKED='checked', IS_DEFAULT='default', ENABLED='enabled'))

    if case == 'ambiguous':
        other.name = 'Target'
    if case == 'manual':
        frame.items.append(dialog)
    if case == 'different dialog':
        view.attrs['class'] = 'BeforeUnloadDialog'
    if case == 'unexpected default':
        cancel.states.add('default')
    if case == 'different process':
        desktop.items[0].get_process_id = lambda: 102

    def reply(status, expected):
        if status == 'ready':
            assert expected == 'watch'
            assert case not in ('manual', 'ambiguous', 'different process')
            frame.items.append(dialog)
            return True
        assert status == 'prompt' and expected == 'confirm'
        if case == 'closed by hand':
            frame.items.clear()
        if case == 'renamed':
            frame.name = 'Another tab'
        if case == 'remember choice':
            checkbox.states.add('checked')
        return case != 'cancelled'

    with patch.object(close, 'exchange', reply), patch.object(close.time, 'sleep'):
        close.watch(target, api, glib)
    assert not checkbox.presses and not cancel.presses
    assert button.presses == ([0] if case == 'switch' else []), case


for scenario in ('switch', 'manual', 'ambiguous', 'different dialog', 'unexpected default',
                 'different process', 'closed by hand', 'renamed', 'remember choice', 'cancelled'):
    simulate(scenario)

print('Brave close confirmation tests passed')
