// ISOCPEUR, the font of the title block. It comes with AutoCAD, so a browser may not have
// it: its letter widths are kept here, and the title block is laid out the same everywhere.

export const ISO_FONT = 'ISOCPEUR';
/** Height of its capitals, and how far letters hang below the line, as parts of the font size. */
export const ISO_CAPS = 0.6445;
export const ISO_DROP = 0.1934;

/** Widths from the font file: one base-36 digit per letter, in steps of STEP font sizes. */
const STEP = 0.0322265625;
const ASCII = 'c6ciemi788ge7e6eeaeegeeeee67eeeemigegeegg6cgeiggggggggimiig8e8ciaeeceecee66e8ieeeececeeieeea6ae';
const LATIN = 'c6eiii6ccmeggemccecbaei779egmmmeiiiiiimeeeeeaaccjggggggekggggiggeeeeeeiceeeeaaccieeeeeeeieeeeeee';
const OTHER: Record<string, number> = { '\u2013': 0.5156, '\u2014': 0.6445, '\u2018': 0.2256, '\u2019': 0.2256, '\u201c': 0.3867, '\u201d': 0.3867 };

/** Width of a text at font size `u`, in the same units. */
export function isoWidth(s: string, u: number) {
  let w = 0;
  for (const c of s) {
    const n = c.codePointAt(0)!;
    const d = n >= 160 ? LATIN[n - 160] : ASCII[n - 32];
    // a letter the font lacks is drawn in another one, so it gets plenty of room
    w += d ? parseInt(d, 36) * STEP : OTHER[c] ?? 1;
  }
  return w * u;
}
