import Cairo from 'cairo';

export const PALETTES = {
    neon: {
        label: 'Neon',
        gradients: [
            [0xff145c, 0xff00cd, 0x9b21ff],
            [0x00ffac, 0x00f6ff, 0x175aff],
            [0xff1649, 0xff6900, 0xffed00],
            [0x521bff, 0xb326ff, 0xff4cf8],
            [0x8bff00, 0xfaff00, 0xff9900],
            [0x00eaff, 0x475aff, 0xff16be],
            [0xffad00, 0xff0066, 0xff36f5],
            [0x00ff34, 0x00ffdb, 0x009dff],
        ],
        complete: [0xc0ff00, 0x00ff85, 0x00ffd9],
        focus: [1, 0, 0, 0.20],
        active: [0.52, 0, 1, 0.43],
    },
    pastel: {
        label: 'Pastel',
        gradients: [
            [0xffaabd, 0xfac8ff],
            [0x98f0df, 0xace0ff],
            [0xffaf92, 0xffe6a8],
            [0xb7b5ff, 0xf0c6ff],
            [0xd0f69e, 0xfff3a5],
            [0x9fd6ff, 0xc3b5ff],
            [0xffdd9d, 0xffacbf],
            [0xaff7ac, 0x8ce7e6],
        ],
        complete: [0xb3ffd4, 0xa2f9ef],
        focus: [1, 0.48, 0.50, 0.30],
        active: [0.82, 0.52, 1, 0.55],
    },
    monochrome: {
        label: 'Monochrome',
        gradients: [
            [0xfafafa, 0xdcdcdc],
            [0x575757, 0x777777],
            [0xbcbcbc, 0x999999],
            [0x373737, 0x545454],
            [0xdddddd, 0xbcbcbc],
            [0x999999, 0x777777],
            [0x707070, 0xaaaaaa],
            [0xcccccc, 0xffffff],
        ],
        complete: [0xeeeeee, 0xc0c0c0],
        focus: [0.5, 0.5, 0.5, 0.34],
        active: [1, 1, 1, 0.39],
    },
    adwaita: {
        label: 'Adwaita',
        gradients: [
            [0xf66151, 0xed333b],
            [0x62a0ea, 0x1c71d8],
            [0xffbe6f, 0xff7800],
            [0xc061cb, 0x9141ac],
            [0xf9f06b, 0xf5c211],
            [0x99c1f1, 0x3584e4],
            [0xdc8add, 0xc061cb],
            [0x57e389, 0x26a269],
        ],
        complete: [0x8ff0a4, 0x2ec27e],
        focus: [0.88, 0.11, 0.14, 0.22],
        active: [0.57, 0.25, 0.67, 0.50],
    },
};

export function eventTagLabel(event) {
    // Match "Sport: Run" and "Sport:Run", skipping URLs and clock times.
    let tag = event.category?.trim();
    if (!tag) {
        const match = event.text?.match(/^\s*(\p{L}[^:\n]*):(?!\/\/)/u);
        if (!match || /^[^:]*\d:\d{2}\b/.test(event.text))
            return '';
        tag = match[1];
    }
    return tag.normalize('NFKC').trim().replace(/\s+/gu, ' ');
}

export function eventTag(event) {
    return eventTagLabel(event).toLowerCase();
}

function colorIndex(key, count) {
    let hash = 2166136261;
    for (const char of key)
        hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
    return (hash >>> 24) % count;
}

export function tagGradient(key, palette) {
    return palette.gradients[colorIndex(key, palette.gradients.length)];
}

export function colorEvents(events, palette = PALETTES.neon) {
    const {gradients} = palette;
    // Reserve category colors first. They depend only on the tag, even on a
    // different date or when several events with the same tag overlap.
    const colored = events.map(event => {
        const tag = eventTag(event);
        const gradient = tag ? tagGradient(tag, palette) : null;
        return {...event, gradient, completedGradient: gradient ?? palette.complete};
    });
    const reserved = new Set(colored.map(event => event.gradient).filter(Boolean));
    for (const [i, event] of colored.entries()) {
        if (event.gradient)
            continue;
        const used = new Set();
        for (const [j, other] of colored.entries()) {
            if (other.gradient && (Math.abs(i - j) <= 2 ||
                (other.start < event.end && event.start < other.end)))
                used.add(other.gradient);
        }
        // Prefer spare colors, then relax the category reservation on busy days.
        const available = gradients.filter(color => !used.has(color));
        const spare = available.filter(color => !reserved.has(color));
        const choices = spare.length ? spare : available.length ? available : gradients;
        event.gradient = choices[colorIndex(event.id, choices.length)];
    }
    return colored;
}

export function paintGradient(cr, colors, x, y, width, height) {
    const fill = new Cairo.LinearGradient(x, y, x + width, y);
    colors.forEach((rgb, i) => fill.addColorStopRGB(i / (colors.length - 1),
        (rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255));
    cr.setSource(fill);
    cr.rectangle(x, y, width, height);
    cr.fill();
}

export function paintInterval(cr, event, x, y, width, height, unit) {
    const colors = event.done ? event.completedGradient : event.gradient;
    paintGradient(cr, colors, x, y, width, height);
    if (event.done) {
        cr.save();
        cr.rectangle(x, y, width, height);
        cr.clip();
        cr.setSourceRGBA(0, 0, 0, 0.6);
        cr.setLineWidth(2 * unit);
        for (let dx = 0; dx < width + height; dx += 6 * unit) {
            cr.moveTo(x + dx, y);
            cr.lineTo(x + dx - height, y + height);
        }
        cr.stroke();
        cr.restore();
    }
}
