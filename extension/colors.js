import Cairo from 'cairo';

const GRADIENTS = [
    [0xff145c, 0xff00cd, 0x9b21ff],
    [0x00ffac, 0x00f6ff, 0x175aff],
    [0xff1649, 0xff6900, 0xffed00],
    [0x521bff, 0xb326ff, 0xff4cf8],
    [0x8bff00, 0xfaff00, 0xff9900],
    [0x00eaff, 0x475aff, 0xff16be],
];
const COMPLETE = [0xc0ff00, 0x00ff85, 0x00ffd9];

// Pick a repeatable gradient from the calendar ID. Avoid repeats among
// neighboring and overlapping events while there are still colors to spare.
export function colorEvents(events) {
    const assigned = [];
    for (const event of events) {
        let hash = 0;
        for (const char of event.id)
            hash = (Math.imul(hash, 31) + char.codePointAt(0)) >>> 0;
        const used = new Set(assigned.slice(-2).map(item => item.gradient));
        for (const item of assigned) {
            if (item.end > event.start)
                used.add(item.gradient);
        }
        let index = hash % GRADIENTS.length;
        if (used.size < GRADIENTS.length) {
            while (used.has(GRADIENTS[index]))
                index = (index + 1) % GRADIENTS.length;
        }
        assigned.push({...event, gradient: GRADIENTS[index]});
    }
    return assigned;
}

export function paintInterval(cr, event, x, y, width, height, unit) {
    const colors = event.done ? COMPLETE : event.gradient;
    const fill = new Cairo.LinearGradient(x, y, x + width, y);
    colors.forEach((rgb, i) => fill.addColorStopRGB(i / (colors.length - 1),
        (rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255));
    cr.setSource(fill);
    cr.rectangle(x, y, width, height);
    cr.fill();
    if (event.done) {
        cr.save();
        cr.rectangle(x, y, width, height);
        cr.clip();
        cr.setSourceRGBA(0.01, 0.1, 0.18, 0.6);
        cr.setLineWidth(2 * unit);
        for (let dx = 0; dx < width + height; dx += 6 * unit) {
            cr.moveTo(x + dx, y);
            cr.lineTo(x + dx - height, y + height);
        }
        cr.stroke();
        cr.restore();
    }
}
