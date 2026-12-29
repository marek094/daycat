import Cairo from 'cairo';
import GLib from 'gi://GLib';

// Each group of eight has one gradient per family, in the same order.
// Monochrome uses lightness bands instead of hues.
const FAMILIES = 8;
const MAX_SAVED_TAGS = 256;

const STYLES = {
    neon: {
        label: 'Neon',
        gradients: [
            [0xff145c, 0xff00cd, 0x9b21ff],
            [0x00ffac, 0x00f6ff, 0x175aff],
            [0xff1649, 0xff6900, 0xffed00],
            [0x521bff, 0xb326ff, 0xff4cf8],
            [0x8bff00, 0xfaff00, 0xff7500],
            [0x00eaff, 0x475aff, 0xff16be],
            [0xffad00, 0xff0066, 0xff36f5],
            [0x00ff34, 0x00ff94, 0x009dff],

            [0xff255a, 0xff4b9e, 0xff93ef],
            [0x26eaff, 0x00b7ff, 0x2266ff],
            [0xff0844, 0xff4433, 0xff8052],
            [0x5715ff, 0x864dff, 0xc680ff],
            [0x24ff6a, 0x9dff00, 0xe9ff47],
            [0x5900ff, 0x105fff, 0x11acff],
            [0xffa51e, 0xff5d6e, 0xff28ac],
            [0x29ffe5, 0x00ffb9, 0x00c785],
        ],
        focus: [1, 0, 0, 0.20],
        active: [0.52, 0, 1, 0.43],
    },
    pastel: {
        label: 'Pastel',
        gradients: [
            [0xffdfae, 0xff93bb, 0xb378f7],
            [0xadffdf, 0x76ebff, 0x728df9],
            [0xffcee6, 0xff928d, 0xff9764],
            [0xc0e1ff, 0xc599ff, 0xe375b1],
            [0xcaf9af, 0xfff590, 0xffaa67],
            [0x97ffef, 0x87baff, 0x997ef6],
            [0xffefaa, 0xffb070, 0xff739b],
            [0xecffa9, 0x8eeeae, 0x40ceb4],

            [0xecc2ff, 0xffa3e4, 0xff806d],
            [0xcbd6ff, 0x86f6f2, 0x60da98],
            [0xffdfa1, 0xf77f9c, 0xa77ee9],
            [0xffcee2, 0xb9a6ff, 0x6bb2ff],
            [0xffefd0, 0xffde81, 0xd4a23a],
            [0xa9f3ff, 0x8d9ef3, 0xce84f0],
            [0xffc7cf, 0xffc17f, 0x96cc51],
            [0xacd4ff, 0x6ae8bf, 0x3fba95],
        ],
        focus: [1, 0.48, 0.50, 0.30],
        active: [0.82, 0.52, 1, 0.55],
    },
    monochrome: {
        label: 'Monochrome',
        gradients: [
            [255, 238, 208],
            [76, 112, 139],
            [252, 193, 128],
            [88, 59, 39],
            [255, 166, 125],
            [168, 85, 45],
            [178, 215, 220],
            [79, 143, 208],

            [169, 226, 218],
            [83, 101, 130],
            [76, 182, 221],
            [92, 75, 42],
            [171, 154, 124],
            [252, 94, 41],
            [254, 204, 139],
            [178, 132, 50],
        ].map(stops => stops.map(level => level * 0x010101)),
        focus: [0.5, 0.5, 0.5, 0.34],
        active: [1, 1, 1, 0.39],
    },
    adwaita: {
        label: 'Adwaita',
        gradients: [
            [0xff7800, 0xde5b95, 0x9141ac],
            [0x57e389, 0x33d1c6, 0x3584e4],
            [0xffbe6f, 0xed333b, 0xa51d2d],
            [0x1a5fb4, 0x9141ac, 0xdc8add],
            [0x8ff0a4, 0xf9f06b, 0xc58203],
            [0x99c1f1, 0x3584e4, 0x613583],
            [0xf5c211, 0xff7800, 0xe01b24],
            [0x8ff0a4, 0x2ec27e, 0x007a7a],

            [0x432461, 0xc061cb, 0xf66183],
            [0x1a5fb4, 0x00a4a8, 0x2ec27e],
            [0x40205f, 0xc01c28, 0xff4458],
            [0x432461, 0xac5ad6, 0x62a0ea],
            [0xff7800, 0xf5c211, 0xf9f06b],
            [0x431d61, 0x1c71d8, 0x33d1c6],
            [0xffbe6f, 0xff8e47, 0xf66183],
            [0x1a5fb4, 0x26a269, 0x149069],
        ],
        focus: [0.88, 0.11, 0.14, 0.22],
        active: [0.57, 0.25, 0.67, 0.50],
    },
};

// All palettes use the same indices, including the cached startup preview.
export function createPalettes(settings = null) {
    const saved = settings?.get_value('tag-color-slots').deepUnpack() ?? {};
    const slots = new Map(Object.entries(saved));
    return Object.fromEntries(Object.entries(STYLES).map(([name, style]) =>
        [name, {...style, slots, settings}]));
}

export const PALETTES = createPalettes();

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

export function fingerprint(key) {
    return GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, key, -1);
}

function preferredSlot(hash) {
    return parseInt(hash.slice(0, 8), 16) % FAMILIES;
}

function assignedGradient(hash, {gradients, slots}) {
    return gradients[slots.get(hash)] ?? gradients[preferredSlot(hash)];
}

export function tagGradient(key, palette) {
    return assignedGradient(fingerprint(key), palette);
}

// Dots and outlines use the exact center of the bar.
export const swatch = gradient => gradient[1];

function pickSlot(hash, used, reserved) {
    const first = preferredSlot(hash);
    // Try all eight signature gradients before their variations.
    const primary = Array.from({length: FAMILIES}, (_, i) => (first + i) % FAMILIES);
    let choices = [...primary, ...primary.map(index => index + FAMILIES)]
        .filter(index => !used.has(index));
    // Spread out today's hues first, then avoid colors of tags from other days.
    for (const taken of [used, reserved]) {
        if (!taken?.size)
            continue;
        const families = new Set([...taken].map(index => index % FAMILIES));
        const distinct = choices.filter(index => !families.has(index % FAMILIES));
        if (distinct.length)
            choices = distinct;
    }
    return choices.find(index => !reserved?.has(index)) ?? choices[0] ?? first;
}

function reserveTags(hashes, {gradients, slots, settings}) {
    const used = new Set();
    const pending = [];
    // Keep established tags stable when an event is added or reordered.
    for (const hash of hashes) {
        const index = slots.get(hash);
        if (index < gradients.length && !used.has(index)) {
            used.add(index);
            // Move active tags to the end of the bounded history.
            slots.delete(hash);
            slots.set(hash, index);
        } else {
            pending.push(hash);
        }
    }
    if (!pending.length || used.size === gradients.length)
        return used;
    const reserved = new Set(slots.values());
    for (const hash of pending.sort()) {
        if (used.size === gradients.length)
            break;
        const index = pickSlot(hash, used, reserved);
        slots.delete(hash);
        slots.set(hash, index);
        used.add(index);
    }
    while (slots.size > MAX_SAVED_TAGS)
        slots.delete(slots.keys().next().value);
    if (settings) {
        // Store only tag fingerprints, never titles or individual event IDs.
        const value = new GLib.Variant('a{su}', Object.fromEntries(slots));
        if (!settings.get_value('tag-color-slots').equal(value))
            settings.set_value('tag-color-slots', value);
    }
    return used;
}

export function colorEvents(events, palette = PALETTES.neon) {
    const {gradients} = palette;
    const tags = events.map(event => {
        const key = eventTag(event);
        return key && fingerprint(key);
    });
    const tagged = reserveTags(new Set(tags.filter(Boolean)), palette);
    let used = new Set(tagged);
    // Untagged events use the rest of the palette across the entire day.
    return events.map((event, i) => {
        const hash = tags[i];
        if (hash)
            return {...event, gradient: assignedGradient(hash, palette)};
        if (used.size === gradients.length)
            used = new Set(tagged.size < gradients.length ? tagged : []);
        const index = pickSlot(fingerprint(event.id), used);
        used.add(index);
        return {...event, gradient: gradients[index]};
    });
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
    paintGradient(cr, event.gradient, x, y, width, height);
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
