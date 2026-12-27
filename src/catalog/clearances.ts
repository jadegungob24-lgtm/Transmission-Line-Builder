// The clearances printed in the NGCP, PEC and TransCo documents, for the Clearance tables
// window. For looking up: the checks use the values set in Design criteria.

/** Where a table comes from. `url` is set only for a copy its owner keeps private in Google Drive. */
export interface Source { id: string; title: string; note: string; url?: string }
export const SOURCES = {
  om: {
    id: 'om', title: 'NGCP O&M Reference Book, 2010 Edition', note: 'Bulletin No. 2009-003, PDF pages 14 and 15',
    url: 'https://drive.google.com/file/d/1MJSp0boM45aJFeE34lVMaHVCkhTVymnR/view',
  },
  pec: { id: 'pec', title: 'Philippine Electrical Code, Part 2, 2020 Edition', note: 'Article 3.4, book pages 87 to 113. Sold by the IIEE' },
  edd: { id: 'edd', title: 'EDD Clearances for High Voltage Transmission Line', note: 'Pages 1 to 3. Quotes NGCP Circular No. 2010-17 and the Planning & Design Standard, Vol. 1' },
  row: {
    id: 'row', title: 'TransCo Guidelines on the Determination of Minimum ROW Width', note: 'Revision B, 23 October 2012, marked Draft. Page 9 for 13.8 and 34.5 kV',
    url: 'https://drive.google.com/file/d/1oydc73tBP8QIzkijIKybyBEfuhP9rFN2/view',
  },
} satisfies Record<string, Source>;
export type SourceId = keyof typeof SOURCES;

export type Cell = number | string | null;
export interface RefTable {
  id: string; title: string; from: SourceId; cite: string; corner: string;
  cols: string[]; rows: { name: string; cells: Cell[] }[]; notes?: string[];
}

// ------------------------------------------------------------------ NGCP, as printed

export const NGCP_GROUND: RefTable = {
  id: 'ngcp-ground', title: 'Height above ground, lines built after the late 90s', from: 'om', cite: 'PDF p. 14, table 1.01. No wind', corner: 'Crossing over',
  cols: ['13.8', '23', '69', '115', '138, 1C', '138, 2C', '230, 1C', '230, 2C', '500 (a)', '500 (b)', '20 DC electrode', '±350 DC'],
  rows: [
    { name: 'Railroad', cells: [7.31, 8.11, 11.5, 12, 12.5, 12.5, 12.57, 12.57, 13.24, 15.01, 8.6, 14.5] },
    { name: 'Public street, highway', cells: [6.4, 5.61, 10, 10.25, 10.5, 10.5, 10.67, 12.57, 13.24, 15.01, 6.1, 12.1] },
    { name: 'Rural or district road', cells: [5.79, 5.61, 8.5, 9, 9.5, 10.5, 10.67, 12.57, 13.24, 15.01, 6.1, 12.1] },
    { name: 'Mountain side', cells: [5.18, 5.61, 7.5, 8.5, 9.5, 9.5, 10.5, 11.05, 11.72, 12.57, 4.6, 10.5] },
    { name: 'Rice field, trail', cells: [4.57, 4.41, 7.5, 8.5, 9.5, 9.5, 10.5, 11.05, 11.72, 12.57, 4.6, 10.5] },
  ],
  notes: [
    '1C and 2C: one and two circuits. Both 500 kV columns are headed 4C in the book, so what separates them is not clear; the EDD sheet uses the higher one.',
    'The third row is printed as "Rural/District railroads". It is read here as roads.',
    'Some values for 13.8 kV, 23 kV and the electrode line are below PEC. Use PEC there.',
  ],
};

export const NGCP_GROUND_OLD: RefTable = {
  id: 'ngcp-old', title: 'Height above ground, lines built on or before the late 90s', from: 'om', cite: 'PDF p. 15, table 1.02', corner: 'Over',
  cols: ['69', '115', '138', '230'],
  rows: [
    { name: 'Railroad', cells: [8.61, 9.09, 9.33, 10.3] },
    { name: 'Roads, highways, driveways', cells: [6.11, 6.59, 6.83, 7.8] },
    { name: 'Pedestrians only', cells: [4.91, 5.39, 5.63, 6.6] },
  ],
};

export const NGCP_CROSSING: RefTable = {
  id: 'ngcp-cross', title: 'Vertical gap between crossing lines', from: 'om', cite: 'PDF p. 14, Standard clearance line to line', corner: 'Lower line',
  cols: ['69', '115', '138', '230', '500'],
  rows: [
    { name: '13.8 kV', cells: [1.11, 1.59, 1.83, 2.8, 5.88] },
    { name: '69 kV', cells: [1.61, 2.1, 2.34, 3.31, 6.39] },
    { name: '115 kV', cells: [null, 2.58, 2.82, 3.79, 6.87] },
    { name: '138 kV', cells: [null, null, 3.06, 4.03, 7.11] },
    { name: '230 kV', cells: [null, null, null, 5, 8.08] },
    { name: '500 kV', cells: [null, null, null, null, 11.16] },
  ],
  notes: ['Columns: the upper line. For 34.5 kV and other voltages not listed, the checks use the formula these values follow: 0.60 m + 0.01 m for each kV between phases above 22 kV, for each line.'],
};

export const NGCP_STRUCTURE: RefTable = {
  id: 'ngcp-struct', title: 'Spacing on the structure', from: 'edd', cite: 'Items V, VIII and IX, from Planning & Design Standard Vol. 1, Table 2', corner: 'Between',
  cols: ['69', '115', '138', '230', '500'],
  rows: [
    { name: 'Phases of one circuit', cells: [2, 3, 3, 4, 8] },
    { name: 'Conductor and structure or guy', cells: [0.64, 1.07, 1.27, 2.11, 3.15] },
  ],
};

// ------------------------------------------------------------------ PEC 2020, worked out by its rules

/** Highest operating voltage to ground (kV): nominal × 1.05, and 550 kV for 500 kV. The DC line at its own voltage. */
const TO_GROUND: Record<string, number> = {
  '13.8': 13.8 / Math.sqrt(3), '34.5': 34.5 / Math.sqrt(3), '69': (69 * 1.05) / Math.sqrt(3), '115': (115 * 1.05) / Math.sqrt(3),
  '138': (138 * 1.05) / Math.sqrt(3), '230': (230 * 1.05) / Math.sqrt(3), '500': 550 / Math.sqrt(3), '±350 DC': 350,
};
const round = (m: number) => Math.round(m * 100) / 100;
/** Rules 3.4.3.3(a) and 3.4.5.7(a): 10 mm for each kV to ground above 22. */
const adder = (col: string) => Math.max(0, 0.01 * (TO_GROUND[col] - 22));
const PEC_COLS = ['13.8', '34.5', '69', '115', '138', '230', '500', '±350 DC'];
const pecRow = (name: string, base: number) => ({ name, cells: PEC_COLS.map((c) => round(base + adder(c))) });
const PEC_BASIS = 'Table value + 0.01 m for each kV to ground above 22 kV, to the nearest cm. Highest voltage: nominal × 1.05, 550 kV for 500 kV, and 350 kV to ground for the DC line.';

export const PEC_GROUND: RefTable = {
  id: 'pec-ground', title: 'Height above ground', from: 'pec', cite: 'Rule 3.4.3.3(a), p. 87, and Table 3.4.3.2(a), p. 89', corner: 'Over', cols: PEC_COLS,
  rows: [
    pecRow('Railroad', 8.1), pecRow('Roads, driveways, farm land', 5.6), pecRow('Pedestrians only', 4.4), pecRow('Water, no sailing', 5.2),
    pecRow('Sailing water, under 0.08 km²', 6.2), pecRow('Sailing water, 0.08 to 0.8 km²', 8.7), pecRow('Sailing water, 0.8 to 8 km²', 10.5), pecRow('Sailing water, over 8 km²', 12.3),
  ],
  notes: [PEC_BASIS, 'Above 1000 m elevation the voltage part grows 3% for each 300 m. Above 98 kV to ground, the 5 mA electrostatic limit can ask for more.'],
};

export const PEC_CROSSING: RefTable = {
  id: 'pec-cross', title: 'Vertical gap between crossing lines', from: 'pec', cite: 'Rule 3.4.4.3(b)(1), p. 96, and Table 3.4.4.3(a), p. 98', corner: 'Lower line',
  cols: ['69', '115', '138', '230', '500'],
  rows: [
    ...['13.8', '69', '115', '138', '230', '500'].map((low) => ({
      name: `${low} kV`, cells: ['69', '115', '138', '230', '500'].map((up) => (Number(low) > Number(up) ? null : round(0.6 + adder(up) + adder(low)))),
    })),
    { name: 'Shield wire or OPGW', cells: ['69', '115', '138', '230', '500'].map((up) => round(0.6 + adder(up))) },
    { name: 'Communication line', cells: ['69', '115', '138', '230', '500'].map((up) => round(1.5 + adder(up))) },
  ],
  notes: ['Columns: the upper line. 0.60 m (1.50 m over a communication line) + 0.01 m for each kV to ground above 22 kV, for each of the two lines.'],
};

export const PEC_BUILDINGS: RefTable = {
  id: 'pec-build', title: 'Buildings, signs and bridges', from: 'pec', cite: 'Tables 3.4.5.3(a)(1), 3.4.5.4(a)(1) and 3.4.5.2(a)(2), with Rule 3.4.5.7', corner: 'Clearance', cols: PEC_COLS,
  rows: [
    pecRow('Beside walls, windows, balconies, signs', 2.3), pecRow('The same, wire swung by wind', 1.4), pecRow('Above a roof people cannot reach', 3.8),
    pecRow('Above a roof or balcony people can reach', 4.1), pecRow('Above a bridge, not attached', 3.8),
  ],
  notes: ['Wind: 290 Pa at 15 °C, final sag. A road or railroad on a bridge also needs its own height from the table above.'],
};

// ------------------------------------------------------------------ one value for the checks

/** What a clearance is looked up for; null = ground without a marked land use. */
export type Ground = 'rail' | 'road' | 'rural' | 'farm' | 'mountain' | 'pedestrian' | 'water' | 'sail' | null;
type Rows = Record<Exclude<Ground, null> | 'open', string | null>;
/** Unmarked ground counts as ground vehicles can cross. */
const PEC_ROW: Rows = {
  rail: 'Railroad', road: 'Roads, driveways, farm land', rural: 'Roads, driveways, farm land', farm: 'Roads, driveways, farm land', mountain: 'Roads, driveways, farm land',
  pedestrian: 'Pedestrians only', water: 'Water, no sailing', sail: 'Sailing water, over 8 km²', open: 'Roads, driveways, farm land',
};
const NGCP_ROW: Rows = {
  rail: 'Railroad', road: 'Public street, highway', rural: 'Rural or district road', farm: 'Rice field, trail', mountain: 'Mountain side',
  pedestrian: 'Rice field, trail', water: null, sail: null, open: 'Rural or district road',
};
const pick = (t: RefTable, row: string | null, col: string): number | null => {
  const v = t.rows.find((r) => r.name === row)?.cells[t.cols.indexOf(col)];
  return typeof v === 'number' ? v : null;
};
const pecCol = (kv: number) => (kv === 350 ? '±350 DC' : String(kv));
const ngcpCol = (kv: number, circuits: 1 | 2) => (kv === 138 || kv === 230 ? `${kv}, ${circuits}C` : kv === 500 ? '500 (b)' : pecCol(kv));

/**
 * The height above ground a standard asks for (m), and whose value it is. NGCP falls back to
 * PEC where it gives none (34.5 kV, water) or less (13.8 kV over a railroad).
 */
export function standardClearance(std: StandardId, kv: number, use: Ground, circuits: 1 | 2): { m: number; by: StandardId } {
  const pec = pick(PEC_GROUND, PEC_ROW[use ?? 'open'], pecCol(kv))!;
  const ngcp = std === 'ngcp' ? pick(NGCP_GROUND, NGCP_ROW[use ?? 'open'], ngcpCol(kv, circuits)) : null;
  return ngcp != null && ngcp >= pec ? { m: ngcp, by: 'ngcp' } : { m: pec, by: 'pec' };
}
/** Voltages (kV) NGCP gives different heights for with one and with two circuits. */
export const BY_CIRCUITS = [138, 230];

/** A wire at a crossing: a conductor by its line's kV, a shield wire or OPGW, or a communication line. */
export type CrossWire = number | 'gw' | 'comm';
/** Whose value a crossing gap is; `calc` = NGCP's formula, for a voltage its table leaves out. */
export type GapFrom = StandardId | 'calc';
export const GAP_FROM: Record<GapFrom, string> = { ngcp: 'NGCP', calc: 'NGCP formula', pec: 'PEC' };
const highest = (kv: number) => (kv === 500 ? 550 : kv === 350 ? 350 : kv * 1.05);
/** The part added for one line: PEC counts its voltage to ground, the NGCP table the voltage between phases. The DC line counts to ground in both. */
const pecPart = (w: CrossWire) => (typeof w !== 'number' ? 0 : Math.max(0, 0.01 * (highest(w) / (w === 350 ? 1 : Math.sqrt(3)) - 22)));
const ngcpPart = (kv: number) => Math.max(0, 0.01 * (highest(kv) - 22));

/**
 * The vertical gap a standard asks for between two wires that cross (m), and whose value it
 * is. NGCP has none for shield wires and communication lines, so PEC is used there.
 */
export function standardGap(std: StandardId, a: CrossWire, b: CrossWire): { m: number; by: GapFrom } {
  if (std === 'ngcp' && typeof a === 'number' && typeof b === 'number') {
    const printed = pick(NGCP_CROSSING, `${Math.min(a, b)} kV`, String(Math.max(a, b)));
    return printed != null ? { m: printed, by: 'ngcp' } : { m: round(0.6 + ngcpPart(a) + ngcpPart(b)), by: 'calc' };
  }
  // a communication line keeps 1.50 m from open conductors, 0.60 m from other grounded wires
  const far = (a === 'comm' && typeof b === 'number') || (b === 'comm' && typeof a === 'number');
  return { m: round((far ? 1.5 : 0.6) + pecPart(a) + pecPart(b)), by: 'pec' };
}

export const STANDARDS = {
  ngcp: { label: 'NGCP standard', tables: [NGCP_GROUND, NGCP_CROSSING, NGCP_STRUCTURE, NGCP_GROUND_OLD] },
  pec: { label: 'PEC 2020 minimum', tables: [PEC_GROUND, PEC_CROSSING, PEC_BUILDINGS] },
} as const;
export type StandardId = keyof typeof STANDARDS;
