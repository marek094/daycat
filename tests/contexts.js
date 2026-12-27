import {currentContext, WindowMarks} from '../extension/contexts.js';

function equal(actual, expected) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const events = [
    {start: 547, end: 590, text: 'Work: Outline'},
    {start: 555, end: 565, text: 'Personal: Call', category: '  Study  Group '},
    {start: 555, end: 570, text: 'Sport: Run'},
    {start: 560, end: 600, text: 'Meeting at 10:30'},
];
const work = {key: 'work', label: 'Work'};
const study = {key: 'study group', label: 'Study Group'};
const sport = {key: 'sport', label: 'Sport'};
equal(currentContext(events, 546), null);
equal(currentContext(events, 547), work);
equal(currentContext(events, 560), study);
equal(currentContext([...events].reverse(), 560), study);
equal(currentContext(events, 565), sport);
equal(currentContext(events, 570), work);
equal(currentContext(events, 590), null);

function document() {
    return {
        title: 'Paper.pdf',
        connectObject(signal, onClose) {
            equal(signal, 'unmanaged');
            this.close = onClose;
        },
    };
}
const first = document();
const second = document();
const marks = new WindowMarks();
marks.toggle(first, work);
marks.toggle(first, study);
equal(marks.has(first, work.key), true);
equal(marks.has(first, study.key), true);
equal(marks.has(second, work.key), false);
const recent = [{text: 'Sport: Yoga'}, {category: 'sport'}, {text: 'WORK: Paper'},
    {text: 'https://example.com'}, {text: 'Meet at 10:30'}];
equal(marks.choices(first, work, recent), [work, study, sport]);
equal(marks.choices(second, null, recent), [sport, {key: 'work', label: 'WORK'}]);
marks.toggle(first, work);
equal(marks.has(first, work.key), false);
equal(marks.has(first, study.key), true);
equal(marks.choices(first, null, []), [study]);
first.close();
equal(marks.choices(first, null, []), []);
print('Window context tests passed');
