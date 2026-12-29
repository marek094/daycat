import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {colorEvents, createPalettes, PALETTES, tagGradient} from '../extension/colors.js';
import {TaskStore} from '../extension/tasks.js';
import {closeChoice, contextOptions, Level, migrateUsageLevel, rememberCloseChoice} from '../extension/usage.js';

if (GLib.getenv('GSETTINGS_BACKEND') !== 'memory')
    throw new Error('Run task tests with GSETTINGS_BACKEND=memory');

function assertEqual(actual, expected) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

function assertThrows(fn) {
    try {
        fn();
    } catch (error) {
        return;
    }
    throw new Error('Expected invalid input to be rejected');
}

const dir = Gio.File.new_for_path(GLib.getenv('DAYCAT_DIR') ?? './extension');
const store = new TaskStore(dir);
const day = '2028-02-29';
const tomorrow = '2028-03-01';
const tasks = [
    {hour: 7, text: 'Breakfast & coffee', done: true},
    {hour: 7, text: 'Feed the cat', done: false},
    {hour: 21, text: '🐈'.repeat(256), done: false},
];

assertEqual(store.read(day), []);
store.write(day, tasks);
assertEqual(new TaskStore(dir).read(day), tasks);
assertEqual(store.read(tomorrow), []);
const edited = store.read(day);
edited[0].done = false;
edited.pop();
assertEqual(store.read(day), tasks);
store.write(tomorrow, edited);

for (const invalid of [
    {hour: -1}, {hour: 24}, {hour: 7.5}, {done: 1},
    {text: ' '}, {text: 'x\0y'}, {text: '🐈'.repeat(257)},
]) {
    assertThrows(() => store.write(day, [edited[0], {...tasks[0], ...invalid}]));
    assertEqual(store.read(day), tasks);
}
assertThrows(() => store.read('2027-02-29'));
assertThrows(() => store.write('2028/03/01', tasks));
store.write(day, []);
assertEqual(store.read(day), []);
assertEqual(store.read(tomorrow), edited);
store.setDone(day, 'calendar 1/event 1', true);
store.setDone(day, 'calendar 2/event 2', true);
store.setDone(day, 'calendar 1/event 1', false);
assertEqual([...new TaskStore(dir).completed(day)], ['calendar 2/event 2']);
assertEqual([...store.completed(tomorrow)], []);
assertEqual(store.read(tomorrow), edited);
print('Task storage tests passed');

// Ruler preferences apply to every day and survive creating a new instance.
const schemas = Gio.SettingsSchemaSource.new_from_directory(
    dir.get_child('schemas').get_path(), Gio.SettingsSchemaSource.get_default(), false);
const schema = schemas.lookup('org.gnome.shell.extensions.daycat.preferences', false);
const ruler = new Gio.Settings({settings_schema: schema});
const preferences = new Gio.Settings({settings_schema: schema});
const zone = 'Europe/Brussels';
const events = colorEvents([
    {start: 488, end: 523, id: 'a', text: 'Work: notes', done: false},
    {start: 492, end: 580, id: 'b', category: 'Work', done: true},
    {start: 700, end: 725, id: 'c', text: 'Personal', done: true},
]);
assertEqual(store.preview(day, zone, PALETTES.neon), []);
store.savePreview(day, zone, events, PALETTES.neon);
const nextLogin = new TaskStore(dir);
const paint = ({start, end, done, gradient}) => [start, end, done, gradient];
const preview = nextLogin.preview(day, zone, PALETTES.neon);
assertEqual(preview.map(paint), events.map(paint));
assertEqual(preview.some(e => e.id || e.category || e.text), false);
assertEqual(nextLogin.preview(tomorrow, zone, PALETTES.neon), []);
assertEqual(nextLogin.preview(day, 'UTC', PALETTES.neon), []);
assertEqual(nextLogin.preview(day, zone, PALETTES.pastel).map(paint),
    colorEvents(events, PALETTES.pastel).map(paint));
nextLogin.savePreview(day, zone, [], PALETTES.neon);
assertEqual(store.preview(day, zone, PALETTES.neon), []);
print('Daycat startup preview tests passed');

// Tags that initially choose the same color keep their distinct assignments
// even if only one is scheduled on the next login.
const tags = Array.from({length: 8}, (_, i) => ({category: `Project ${i}`}));
const first = createPalettes(ruler);
const colors = colorEvents(tags, first.neon).map(event => event.gradient);
const saved = preferences.get_value('tag-color-slots').deepUnpack();
assertEqual(Object.keys(saved).length, tags.length);
assertEqual(Object.keys(saved).every(key => /^[0-9a-f]{64}$/.test(key)), true);
const restored = createPalettes(preferences);
for (const [i, tag] of tags.entries()) {
    const key = tag.category.toLowerCase();
    assertEqual(tagGradient(key, restored.neon), colors[i]);
    assertEqual(colorEvents([tag], restored.neon)[0].gradient, colors[i]);
    const index = first.neon.gradients.indexOf(colors[i]);
    assertEqual(tagGradient(key, restored.pastel), restored.pastel.gradients[index]);
}
print('Daycat tag color persistence tests passed');

assertEqual(preferences.get_int('start-hour'), 7);
assertEqual(preferences.get_int('end-hour'), 22);
assertEqual(preferences.get_string('palette'), 'neon');
migrateUsageLevel(preferences);
assertEqual(preferences.get_user_value('usage-level'), null);
assertEqual(ruler.get_int('usage-level'), Level.CONTROLS);
const levelKey = schema.get_key('usage-level');
for (const invalid of [-1, 5])
    assertEqual(levelKey.range_check(new GLib.Variant('i', invalid)), false);
const action = preferences.create_action('usage-level');
for (const [level, controls, multiple, panel] of [
    [0, false, false, false],
    [1, false, false, false],
    [2, true, false, false],
    [3, true, true, false],
    [4, true, true, true],
]) {
    action.activate(new GLib.Variant('i', level));
    assertEqual(ruler.get_int('usage-level'), level);
    assertEqual(new Gio.Settings({settings_schema: schema}).get_int('usage-level'), level);
    assertEqual(contextOptions(level), {controls, multiple, panel});
}
assertEqual(preferences.get_boolean('smart-notifications'), false);
assertEqual(preferences.get_boolean('notification-starts'), false);
assertEqual(preferences.get_boolean('notification-focus'), true);
assertEqual(preferences.get_int('notification-lead'), 2);
assertEqual(preferences.get_int('notification-extension'), 10);
assertEqual(closeChoice(ruler, 'research'), null);
rememberCloseChoice(preferences, 'research', 'close');
rememberCloseChoice(preferences, null, 'remove');
assertEqual(closeChoice(ruler, 'research'), 'close');
assertEqual(closeChoice(ruler, 'teaching'), 'remove');
const remembered = ruler.get_value('window-close-choices').deepUnpack();
assertEqual(Object.keys(remembered).every(key => key === '*' || /^[0-9a-f]{64}$/.test(key)), true);
preferences.reset('window-close-choices');
assertEqual(closeChoice(ruler, 'research'), null);

// Old switches are read once, including combinations the new UI no longer offers.
for (const [contexts, clicks, multiple, expected] of [
    [false, true, true, Level.INDICATOR],
    [true, false, false, Level.CONTEXTS],
    [true, true, false, Level.CONTROLS],
    [true, true, true, Level.MULTIPLE],
    [true, false, true, Level.MULTIPLE],
]) {
    preferences.reset('usage-level');
    preferences.reset('usage-level-migrated');
    preferences.set_boolean('enable-contexts', contexts);
    preferences.set_boolean('click-contexts', clicks);
    preferences.set_boolean('multiple-contexts', multiple);
    migrateUsageLevel(ruler);
    assertEqual(preferences.get_int('usage-level'), expected);
    preferences.set_int('usage-level', Level.PANEL);
    migrateUsageLevel(preferences);
    assertEqual(ruler.get_int('usage-level'), Level.PANEL);
    preferences.reset('usage-level');
    migrateUsageLevel(ruler);
    assertEqual(preferences.get_user_value('usage-level'), null);
}
for (const key of ['usage-level-migrated', 'enable-contexts', 'click-contexts', 'multiple-contexts'])
    preferences.reset(key);
assertEqual(preferences.set_int('start-hour', 0), true);
assertEqual(preferences.set_int('end-hour', 24), true);
assertEqual(ruler.get_int('start-hour'), 0);
assertEqual(ruler.get_int('end-hour'), 24);
assertEqual(schema.get_key('start-hour').range_check(new GLib.Variant('i', 24)), false);
assertEqual(schema.get_key('end-hour').range_check(new GLib.Variant('i', 0)), false);
for (const palette of ['pastel', 'monochrome', 'adwaita', 'neon']) {
    assertEqual(preferences.set_string('palette', palette), true);
    assertEqual(ruler.get_string('palette'), palette);
}
assertEqual(schema.get_key('palette').range_check(new GLib.Variant('s', 'unknown')), false);
const changes = [];
ruler.connect('changed::tick-position', () => changes.push(ruler.get_string('tick-position')));
assertEqual(ruler.get_string('tick-position'), 'bottom');
assertEqual(schema.get_key('tick-position').range_check(new GLib.Variant('s', 'left')), false);
assertEqual(preferences.set_string('tick-position', 'top'), true);
assertEqual(new Gio.Settings({settings_schema: schema}).get_string('tick-position'), 'top');
preferences.reset('tick-position');
assertEqual(changes, ['top', 'bottom']);
const thicknessKey = 'single-interval-thickness';
assertEqual(ruler.get_int(thicknessKey), 100);
for (const percent of [50, 93, 125, 150]) {
    assertEqual(preferences.set_int(thicknessKey, percent), true);
    assertEqual(ruler.get_int(thicknessKey), percent);
    assertEqual(new Gio.Settings({settings_schema: schema}).get_int(thicknessKey), percent);
}
preferences.reset(thicknessKey);
assertEqual(ruler.get_int(thicknessKey), 100);
assertEqual(store.read(tomorrow), edited);
print('Daycat preference tests passed');
