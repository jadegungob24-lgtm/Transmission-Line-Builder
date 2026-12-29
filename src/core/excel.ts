import type { Cell, Row, Sheet, SheetData } from 'write-excel-file/browser';
import { DEF_BY_ID, insulatorRange, modelOf, structureHeight } from '../catalog/structures';
import { VOLTAGES, type VoltageId } from '../catalog/voltages';
import { bearingDeg } from './geo';
import { crsTitle, projectSt, gridLine } from './crs';
import { ownText, projectWidths, traceAlignmentChains } from './row';
import { pathLengthM, roadConnections, roadId, ROAD_STYLE } from './roads';
import { roadPath, structureTag } from './store';
import type { TowerType } from './lineDesign';
import { sameCode, typesAt, type InsulatorKey, type Takeoff, type TakeoffRules } from './takeoff';
import type { Road, Span, Structure } from './types';
import { angleRemark, lineAngle, neighbours } from '../network/connectivity';

// NGCP-format Tower Schedule & Bill of Materials Excel (.xlsx) builder.
// Mirrors the standard interleaved Structure / Span row layout with live Excel
// formulas for forward spans, km+m stationing, wind spans, deviation angles
// (decimal & DMS), automatic DQ4–DV4 tower classification, spacer dampers,
// hardware & insulator totals, conductor/OPGW cable lengths with 5% sag,
// and tower-type COUNTIF summary.

const M_TO_FT = 3.280839895;

const BORDER = { borderStyle: 'thin' as const, borderColor: '#B8C4D4' };
const HEAD_BORDER = { borderStyle: 'thin' as const, borderColor: '#64748B' };

export const headCell = (
  value: string,
  extra: Partial<Exclude<Cell, string | number | boolean | Date | null | undefined>> = {},
): Cell => ({
  value,
  fontWeight: 'bold',
  fontSize: 10,
  backgroundColor: '#DCE6F1',
  textColor: '#0F172A',
  align: 'center',
  alignVertical: 'center',
  wrap: true,
  ...HEAD_BORDER,
  ...extra,
});

export const strCell = (
  value: string | null,
  extra: Partial<Exclude<Cell, string | number | boolean | Date | null | undefined>> = {},
): Cell => ({
  value: value ?? undefined,
  type: value == null ? undefined : String,
  fontSize: 10,
  align: 'center',
  alignVertical: 'center',
  ...BORDER,
  ...extra,
});

export const numCell = (
  value: number,
  format: string,
  extra: Partial<Exclude<Cell, string | number | boolean | Date | null | undefined>> = {},
): Cell => ({
  value,
  type: Number,
  format,
  fontSize: 10,
  align: 'right',
  alignVertical: 'center',
  ...BORDER,
  ...extra,
});

/** Live Excel formula cell (formula string MUST omit leading '=' for valid OOXML). */
const fmlCell = (
  formula: string,
  format?: string,
  extra: Partial<Exclude<Cell, string | number | boolean | Date | null | undefined>> = {},
): Cell => ({
  value: formula,
  type: 'Formula',
  format,
  fontSize: 10,
  align: 'right',
  alignVertical: 'center',
  ...BORDER,
  ...extra,
});

const emptyRow = (len = 28): Row => Array.from({ length: len }, () => null);

/** Build a 28-column (A..AB) row initialized with nulls, setting entries by 0-based col index. */
function makeRow(entries: Record<number, Cell>, fillBlankBorders?: { from: number; to: number; bg?: string }): Row {
  const row: Row = Array.from({ length: 28 }, () => null);
  if (fillBlankBorders) {
    for (let c = fillBlankBorders.from; c <= fillBlankBorders.to; c++) {
      row[c] = {
        value: undefined,
        fontSize: 10,
        backgroundColor: fillBlankBorders.bg,
        ...BORDER,
      };
    }
  }
  for (const [k, v] of Object.entries(entries)) {
    row[Number(k)] = v;
  }
  return row;
}

const NGCP_COLUMNS: { width: number }[] = [
  { width: 3 },  // A: margin
  { width: 20 }, // B: TOWER No.
  { width: 7 },  // C: STATION (km.)
  { width: 12 }, // D: STATION (meter)
  { width: 13 }, // E: SPAN Actual (Forward)
  { width: 12 }, // F: SPAN Wind
  { width: 11 }, // G: Deviation Angle (Decimal)
  { width: 13 }, // H: Deviation Angle (DMS)
  { width: 12 }, // I: POLE / TOWER Type
  { width: 11 }, // J: Structure Height (ft)
  { width: 14 }, // K: Easting
  { width: 15 }, // L: Northing
  { width: 11 }, // M: Elevation
  { width: 11 }, // N: Conductor Suspension String
  { width: 11 }, // O: Conductor Tension String
  { width: 10 }, // P: Conductor Jumper String
  { width: 10 }, // Q: Conductor Jumper Spacer
  { width: 10 }, // R: Conductor Spacer Damper
  { width: 11 }, // S: OPGW Suspension Assy
  { width: 10 }, // T: OPGW Tension Assy
  { width: 9 },  // U: OPGW Joint Box
  { width: 11 }, // V: OPGW Vibration Damper
  { width: 8 },  // W: Grounding Type G1
  { width: 8 },  // X: Grounding Type G2
  { width: 9 },  // Y: Danger Sign
  { width: 10 }, // Z: Ground Patrol Number
  { width: 12 }, // AA: Plan & Profile (Sheet No.)
  { width: 28 }, // AB: REMARKS
];

function sanitizeSheetName(name: string, used: Set<string>): string {
  const base = name.replace(/[\\/?*[\]:]+/g, ' ').trim().slice(0, 31) || 'Tower Schedule';
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  for (let i = 2; i < 99; i++) {
    const suffix = ` (${i})`;
    const candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
  }
  return base;
}

/** The quantities of a line under the project's own rules; the sheet then follows those instead of the standard ones. */
export interface LineQuantities { take: Takeoff; rules: TakeoffRules; towers: TowerType[]; /** The wire length was typed. */ typedLength: boolean }

/** The tower type at the angle in cell `g`, as a live formula. */
function typeFormula(g: string, towers: TowerType[]): string {
  const list = towers.filter((t) => t.over != null).sort((a, b) => b.over! - a.over!);
  return list.reduceRight((rest, t) => (t.over === 0 ? `"${t.code}"` : `IF(${g}>${t.over},"${t.code}",${rest})`), '""');
}

/**
 * Build one NGCP-format Tower Schedule sheet for a single ordered line alignment.
 */
function buildNgcpLineSheet(
  title: string,
  sheetName: string,
  sts: Structure[],
  voltageId: VoltageId | null,
  isConnectedLine: boolean,
  own: LineQuantities | null = null,
): Sheet<unknown> {
  const data: SheetData = [];

  // Determine line parameters (circuits & ground wires) from the voltage class / structures
  const sampleLineSt = sts.find((s) => DEF_BY_ID[s.defId]?.role === 'line');
  const vId: VoltageId = voltageId ?? sampleLineSt?.voltage ?? sts[0]?.voltage ?? 'v230';
  const vSpec = VOLTAGES[vId];
  const circuits = sampleLineSt ? Math.max(1, DEF_BY_ID[sampleLineSt.defId].circuits) : 2;
  const phases = own ? own.rules.phases : circuits * 3; // 6 for double-circuit, 3 for single-circuit
  const groundWires = own ? own.rules.gwWires : Math.max(1, vSpec.groundWires);
  /** Insulators in a set, and what is added to the total: "42" or "42+20". */
  const pieces = (k: InsulatorKey) => own && `${own.take.insulators[k].per}${own.take.insulators[k].plus ? `+${own.take.insulators[k].plus}` : ''}`;
  const bundle = own ? own.rules.bundle : vSpec.bundle; // wires per phase
  const jumperPerTower = phases * 2; // 12 for DC, 6 for SC
  const jumperSpacerPerTower = circuits >= 2 ? 78 : 39;
  const opgwTensionPerStruct = groundWires * 2; // 4 for 2 OPGWs, 2 for 1 OPGW
  const spacerDivisor = phases === 6 ? 10 : Math.round(60 / phases); // 60m sub-span spacing

  // Rows 1–3: top blank rows
  data.push(emptyRow(), emptyRow(), emptyRow());

  // Row 4: Title row
  data.push(
    makeRow({
      1: {
        value: title.toUpperCase(),
        fontWeight: 'bold',
        fontSize: 13,
        textColor: '#0F172A',
        columnSpan: 12,
        height: 22,
        alignVertical: 'center',
      },
    }),
  );

  // Row 5: blank spacer
  data.push(emptyRow());

  // Row 6: Group header row (merged horizontally & vertically matching NGCP template;
  // overlapped slots are left as null as required by write-excel-file)
  data.push(
    makeRow({
      1: headCell('T O W E R No.', { rowSpan: 2, height: 28 }),
      2: headCell('S T A T I O N No.', { columnSpan: 2 }),
      4: headCell('S P A N\n(meters)', { columnSpan: 2 }),
      6: headCell('Deviation Angle', { columnSpan: 2 }),
      8: headCell('P O L E / T O W E R\nType', { rowSpan: 2 }),
      9: headCell('Structure\nHeight\n(ft)', { rowSpan: 2 }),
      10: headCell(`C O O R D I N A T E S\n(${crsTitle()})`, { columnSpan: 3 }),
      13: headCell('C O N D U C T O R', { columnSpan: 5 }),
      18: headCell('O P G W', { columnSpan: 4 }),
      22: headCell('G R O U N D I N G', { columnSpan: 2 }),
      24: headCell('Danger\nSign', { rowSpan: 2 }),
      25: headCell('Ground\nPatrol\nNumber', { rowSpan: 2 }),
      26: headCell('Plan & Profile\n(Sheet No.)', { rowSpan: 2 }),
      27: headCell('REMARKS', { rowSpan: 2 }),
    }),
  );

  // Row 7: Sub-header row (slots overlapped by rowSpan: 2 above are left null)
  data.push(
    makeRow({
      2: headCell('(km.)', { height: 34 }),
      3: headCell('(meter)'),
      4: headCell('Actual\n(Forward)'),
      5: headCell('Wind'),
      6: headCell('Decimal\n(°)'),
      7: headCell('DMS'),
      10: headCell('Easting'),
      11: headCell('Northing'),
      12: headCell('Elevation'),
      13: headCell('Suspension\nString'),
      14: headCell('Tension\nString'),
      15: headCell('Jumper\nString'),
      16: headCell('Jumper\nSpacer'),
      17: headCell('Spacer\nDamper'),
      18: headCell('Suspension\nAssy'),
      19: headCell('Tension\nAssy'),
      20: headCell('Joint\nBox'),
      21: headCell('Vibration\nDamper'),
      22: headCell('Type\nG1'),
      23: headCell('Type\nG2'),
    }),
  );

  // Interleaved Structure rows (8, 10, 12, ...) & Span rows (9, 11, 13, ...)
  const firstRow = 8;
  const n = sts.length;
  const lastRow = n > 0 ? firstRow + 2 * (n - 1) : firstRow;

  for (let i = 0; i < n; i++) {
    const st = sts[i];
    const r = firstRow + 2 * i; // 1-based Excel row for this structure
    const def = DEF_BY_ID[st.defId];
    const isStation = def.role !== 'line';
    const c = projectSt(st);
    const elevM = st.elev;
    const heightFt = structureHeight(st) * M_TO_FT;
    const isFirst = i === 0;
    const isLast = i === n - 1;
    const isInterior = !isFirst && !isLast;

    // Station formulas (km only displayed when crossing into a new km; meter is MOD 1000)
    let kmCell: Cell = strCell(null);
    let mCell: Cell = strCell(null);
    if (isConnectedLine && i >= 1) {
      const cumFormula = `SUM($E$9:E${r - 1})`;
      const prevCumFormula = i >= 2 ? `SUM($E$9:E${r - 3})` : '0';
      kmCell = fmlCell(
        `IF(INT(${cumFormula}/1000)>INT(${prevCumFormula}/1000),INT(${cumFormula}/1000),"")`,
        '0',
        { align: 'center', fontWeight: 'bold' },
      );
      mCell = fmlCell(`MOD(${cumFormula},1000)`, '#,##0.000');
    }

    // Wind span = average of back span (E{r-1}) and forward span (E{r+1})
    const windCell: Cell =
      isConnectedLine && isInterior
        ? fmlCell(`(E${r - 1}+E${r + 1})/2`, '#,##0.000')
        : strCell(null);

    // Deviation angle (Decimal & DMS) computed live from Easting (K) & Northing (L)
    let angleDecCell: Cell = strCell(null);
    let angleDmsCell: Cell = strCell(null);
    if (isConnectedLine && isInterior) {
      const dot = `(K${r}-K${r - 2})*(K${r + 2}-K${r})+(L${r}-L${r - 2})*(L${r + 2}-L${r})`;
      const denom = `(E${r - 1}*E${r + 1})`;
      angleDecCell = fmlCell(
        `IFERROR(DEGREES(ACOS(MAX(-1,MIN(1,(${dot})/${denom})))),0)`,
        '0.00',
      );
      angleDmsCell = fmlCell(`TEXT(G${r}/24,"[h]° mm' ss")&CHAR(34)`, undefined, { align: 'center' });
    }

    // Tower Type: GANTRY for stations, live NGCP angle classification formula for interior towers, DT4 for dead-end terminal towers
    let typeCell: Cell;
    if (st.typeCode) {
      typeCell = strCell(st.typeCode, { fontWeight: 'bold' });
    } else if (own && !(isConnectedLine && isInterior)) {
      typeCell = strCell(isStation ? 'GANTRY' : null, { fontWeight: 'bold' });
    } else if (own) {
      typeCell = fmlCell(typeFormula(`G${r}`, typesAt(own.towers, st.voltage)), undefined, { align: 'center', fontWeight: 'bold' });
    } else if (isStation) {
      typeCell = strCell('GANTRY', { fontWeight: 'bold' });
    } else if (isConnectedLine && isInterior) {
      typeCell = fmlCell(
        `IF(G${r}<=1,"DQ4",IF(G${r}<=5,"DR4",IF(G${r}<=10,"DS4",IF(G${r}<=30,"DT4",IF(G${r}<=60,"DU4","DV4")))))`,
        undefined,
        { align: 'center', fontWeight: 'bold' },
      );
    } else {
      typeCell = strCell('DT4', { fontWeight: 'bold' });
    }

    // Strings follow the structure placed. A strain tower ends the wires of each span on it; at the
    // end of the line there is one span and no jumper, like at a station. A suspension tower hangs each
    // phase from one string. Poles do not say how they hold the wires: blank unless entered in the schedule.
    const hw = st.list?.hw ?? {};
    const strain = !isStation && modelOf(st).strain;
    const hangs = def.category === 'tower' && !isStation && !strain;
    const through = strain && !(isConnectedLine && (isFirst || isLast));
    const qty = (v: number | null | undefined): Cell => (v == null ? strCell('-') : numCell(v, '#,##0', { align: 'center' }));
    const mine = own?.take.rows[i].qty;
    const aboveMax = own?.take.rows[i].aboveMax ?? null;
    /** Stands out on the sheet: the angle is more than the tower type is made for. */
    const marked = (cell: Cell): Cell => (aboveMax == null ? cell : { ...(cell as object), backgroundColor: '#FECACA', textColor: '#991B1B', fontWeight: 'bold' } as Cell);
    const byHand = !own && !isStation && !strain && !hangs && hw.tension == null;

    const baseRemark = `${def.short} · ${vSpec.label} · ${c.label}${c.outside ? ' (outside zone)' : ''}${byHand ? ' · insulators not counted' : ''}`;
    const remarkCell: Cell = aboveMax != null
      ? marked(strCell(`Line angle above the ${aboveMax}° limit of ${own!.take.rows[i].type} · ${baseRemark}`, { align: 'left' }))
      : isConnectedLine && isInterior && !isStation && def.maxAngle != null
        ? fmlCell(
            `IF(G${r}>90.5,"Exceeds ${def.maxAngle}° limit (above 90° max)",IF(G${r}>${def.maxAngle + 0.5},"Exceeds ${def.maxAngle}° limit — use "&IF(G${r}>30,"Dead-End","Angle or Dead-End")&" tower","${baseRemark}"))`,
            undefined,
            { align: 'left' },
          )
        : strCell(baseRemark, { align: 'left' });

    data.push(
      makeRow(
        {
          1: strCell(structureTag(st), { align: 'left', fontWeight: 'bold' }),
          2: kmCell,
          3: mCell,
          4: strCell(null),
          5: windCell,
          6: marked(angleDecCell),
          7: marked(angleDmsCell),
          8: marked(typeCell),
          9: numCell(heightFt, '0.0', { align: 'center' }),
          10: numCell(c.easting, '#,##0.000'),
          11: numCell(c.northing, '#,##0.000'),
          12: numCell(elevM, '0.0'),
          13: qty(mine ? mine.suspension : hangs ? phases : isStation || strain ? 0 : null),
          14: qty(mine ? mine.tension : hw.tension ?? (isStation ? phases : strain ? (through ? phases * 2 : phases) : hangs ? 0 : null)),
          15: qty(mine ? mine.jumperString : hw.jumperString ?? (through ? jumperPerTower : hangs ? 0 : null)),
          16: qty(mine ? mine.jumperSpacer : through ? jumperSpacerPerTower : hangs ? 0 : null),
          17: strCell(null),
          18: qty(mine ? mine.gwSuspension : hw.gwSuspension ?? (hangs ? groundWires : isStation || strain ? 0 : null)),
          19: qty(mine ? mine.gwTension : hw.gwTension ?? (isStation || strain ? opgwTensionPerStruct : hangs ? 0 : null)),
          20: qty(mine ? mine.jointBox : 2),
          21: strCell(null),
          22: qty(mine ? mine.g1 : 2),
          23: qty(mine ? mine.g2 : 2),
          24: qty(mine ? mine.danger : 2),
          25: qty(mine ? mine.groundPatrol : 2),
          26: strCell(null),
          27: remarkCell,
        },
        { from: 1, to: 27 },
      ),
    );

    // Interleaved Span row between structure i and structure i + 1
    if (i < n - 1) {
      const sr = r + 1;
      const spanEntries: Record<number, Cell> = {};
      if (isConnectedLine) {
        spanEntries[4] = fmlCell(
          `SQRT((K${r + 2}-K${r})^2+(L${r + 2}-L${r})^2)`,
          '#,##0.000',
          { backgroundColor: '#F8FAFC' },
        );
        const spanCell = { align: 'center' as const, backgroundColor: '#F8FAFC' };
        const typedDampers = own && mine!.spacerDamper !== own.take.rows[i].auto.spacerDamper;
        spanEntries[17] = typedDampers
          ? numCell(mine!.spacerDamper ?? 0, '#,##0', spanCell)
          : fmlCell(own ? `ROUNDUP((E${sr}/${own.rules.damperEvery})*${own.rules.damperSet},0)` : `ROUNDUP(E${sr}/${spacerDivisor},0)`, '#,##0', spanCell);
        spanEntries[21] = !own ? numCell(2, '#,##0', spanCell) : mine!.gwDamper == null ? strCell('-', spanCell) : numCell(mine!.gwDamper, '#,##0', spanCell);
      }
      data.push(makeRow(spanEntries, { from: 1, to: 27, bg: '#F8FAFC' }));
    }
  }

  // Trailing row below last structure (matches user template spacing before totals)
  if (n > 0) {
    const trailingRowIdx = lastRow + 1; // eslint-disable-line @typescript-eslint/no-unused-vars
    data.push(emptyRow());
  }

  // ---- Summary & Bill of Materials (BOM) Block (all live Excel formulas) ----
  if (n > 0) {
    const sumSpanRow = lastRow + 2; // 1-based Excel row
    const firstSpanRow = firstRow + 1;
    const lastSpanRow = n > 1 ? lastRow - 1 : firstRow;

    // Row sumSpanRow: Total actual route length
    data.push(
      makeRow({
        3: strCell('Total Route Length (m)', { align: 'right', fontWeight: 'bold', borderStyle: undefined }),
        4: isConnectedLine && n > 1
          ? fmlCell(`SUM(E${firstSpanRow}:E${lastSpanRow})`, '#,##0.000', {
              fontWeight: 'bold',
              backgroundColor: '#EEF2FF',
            })
          : numCell(0, '#,##0.000', { fontWeight: 'bold', backgroundColor: '#EEF2FF' }),
      }),
    );

    // Blank spacer row (sumSpanRow + 1)
    data.push(emptyRow());

    // Row asmRow: Assembly totals + base route length for cable BOM
    const asmRow = sumSpanRow + 2;
    const sumCol = (col: string) =>
      fmlCell(`SUM(${col}${firstRow}:${col}${lastRow})`, '#,##0', {
        align: 'center',
        fontWeight: 'bold',
        backgroundColor: '#DCE6F1',
      });

    data.push(
      makeRow({
        3: fmlCell(`E${sumSpanRow}`, '#,##0.000', { fontWeight: 'bold' }),
        4: own?.typedLength
          ? numCell(own.take.used, '#,##0.000', { fontWeight: 'bold', backgroundColor: '#FEF9C3' })
          : fmlCell(`E${sumSpanRow}`, '#,##0.000', { fontWeight: 'bold', backgroundColor: '#FEF9C3' }),
        8: strCell('assembly', { fontWeight: 'bold', backgroundColor: '#DCE6F1' }),
        13: sumCol('N'),
        14: sumCol('O'),
        15: sumCol('P'),
        16: sumCol('Q'),
        17: sumCol('R'),
        18: sumCol('S'),
        19: sumCol('T'),
        20: sumCol('U'),
        21: sumCol('V'),
        22: sumCol('W'),
        23: sumCol('X'),
        24: sumCol('Y'),
        25: sumCol('Z'),
      }),
    );

    // Row condRow: Conductor length & Insulators disc counts
    const condRow = asmRow + 1;
    data.push(
      makeRow({
        2: strCell(bundle > 1 ? `conductor length (${bundle} wires per phase)` : 'conductor length', { align: 'left', columnSpan: 2, fontWeight: 'bold' }),
        4: fmlCell(`E${asmRow}*${phases}${bundle > 1 ? `*${bundle}` : ''}`, '#,##0.000'),
        5: numCell(own ? own.rules.extraPct / 100 : 0.05, own ? '0.##%' : '0%', { align: 'center', backgroundColor: '#FEF9C3' }),
        8: strCell('insulators', { fontWeight: 'bold', backgroundColor: '#E2E8F0' }),
        13: fmlCell(`N${asmRow}*${pieces('suspension') ?? 44}`, '#,##0', { align: 'center', fontWeight: 'bold' }),
        14: fmlCell(`O${asmRow}*${pieces('tension') ?? 88}`, '#,##0', { align: 'center', fontWeight: 'bold' }),
        15: fmlCell(`P${asmRow}*${pieces('jumper') ?? 21}`, '#,##0', { align: 'center', fontWeight: 'bold' }),
      }),
    );

    // Row sagRow: Conductor length with 5% sag
    data.push(
      makeRow({
        2: strCell(own ? `conductor length with ${own.rules.extraPct}% sag` : 'conductor length with 5% sag', { align: 'left', columnSpan: 2, fontWeight: 'bold' }),
        4: fmlCell(`E${condRow}*(1+F${condRow})`, '#,##0.000', { fontWeight: 'bold' }),
        5: fmlCell(`E${condRow}*F${condRow}`, '#,##0.000'),
      }),
    );

    // Row jointRow: Joint & repair assembly (1 per 2,000 m reel)
    data.push(
      makeRow({
        2: strCell('joint & repair assembly', { align: 'left', columnSpan: 2, fontWeight: 'bold' }),
        4: own
          ? fmlCell(`E${condRow}/${own.rules.jointEvery}`, '#,##0.00', { align: 'center', fontWeight: 'bold' })
          : fmlCell(`ROUNDUP(E${condRow}/2000,0)`, '#,##0', { align: 'center', fontWeight: 'bold' }),
        ...(own ? { 5: fmlCell(`E${condRow + 2}*${own.rules.sleevesPerJoint}`, '#,##0.00', { align: 'center' as const, fontWeight: 'bold' as const }) } : {}),
      }),
    );

    // Row ttHeadRow: Tower Type summary table header
    data.push(
      makeRow({
        9: headCell('Angle Range'),
        10: headCell('Tower Type'),
        11: headCell('Number of Towers'),
        12: headCell('Symbol'),
      }),
    );

    // Row opgwSagRow: OPGW 5% sag factor
    const opgwSagRow = asmRow + 5;
    data.push(
      makeRow({
        5: numCell(own ? own.rules.gwExtraPct / 100 : 0.05, own ? '0.##%' : '0%', { align: 'center', backgroundColor: '#FEF9C3' }),
      }),
    );

    // Rows ttStart..ttStart+5: OPGW length + DQ4–DV4 COUNTIF summary table
    const ttStart = opgwSagRow + 1;
    const range = (t: TowerType) => (t.angleMin == null && t.angleMax == null ? '-' : `${t.angleMin ?? 0}°-${t.angleMax ?? 180}°`);
    // one row for each code, as they are counted; its entries can differ in what they are for
    const each = (code: string, text: (t: TowerType) => string) => {
      const here = typesAt(own!.towers, vId).filter((t) => sameCode(t.code, code));
      return [...new Set((here.length ? here : own!.towers.filter((t) => sameCode(t.code, code))).map(text))].join(' / ');
    };
    const towerTypes: { range: string; code: string; symbol: string }[] = own ? own.take.types.map(({ code }) => ({ range: each(code, range), code, symbol: each(code, (t) => t.config ?? '-') })) : [
      { range: '0°-1°', code: 'DQ4', symbol: 'Triangle' },
      { range: '0°-5°', code: 'DR4', symbol: 'Triangle' },
      { range: '0°-10°', code: 'DS4', symbol: 'Triangle' },
      { range: '0°-30°', code: 'DT4', symbol: 'Square' },
      { range: '0°-60°', code: 'DU4', symbol: 'Square' },
      { range: '61°-90°', code: 'DV4', symbol: 'Square' },
    ];

    towerTypes.forEach((tt, idx) => {
      const rr = ttStart + idx;
      const entries: Record<number, Cell> = {
        9: strCell(tt.range),
        10: strCell(tt.code, { fontWeight: 'bold' }),
        // a longer code (DT4+3BE) belongs to its type too, which COUNTIF would miss
        11: own && sts.some((s) => s.typeCode && !own.towers.some((t) => t.code.toUpperCase() === s.typeCode!.toUpperCase()))
          ? numCell(own.take.types[idx].count, '#,##0', { align: 'center' })
          : fmlCell(`COUNTIF(I${firstRow}:I${lastRow},K${rr})`, '#,##0', { align: 'center' }),
        12: strCell(tt.symbol),
      };
      if (idx === 0) {
        entries[2] = strCell('OPGW', { align: 'left', columnSpan: 2, fontWeight: 'bold' });
        entries[4] = fmlCell(`E${asmRow}*${groundWires}`, '#,##0.000');
        entries[5] = fmlCell(`E${rr}*(1+F${opgwSagRow})`, '#,##0.000', { fontWeight: 'bold' });
      }
      data.push(makeRow(entries));
    });

    // Total of Towers row
    data.push(
      makeRow({
        10: strCell('Total of Towers', { fontWeight: 'bold', backgroundColor: '#DCE6F1' }),
        11: fmlCell(`SUM(L${ttStart}:L${ttStart + towerTypes.length - 1})`, '#,##0', {
          align: 'center',
          fontWeight: 'bold',
          backgroundColor: '#DCE6F1',
        }),
      }),
    );
  }

  return {
    data,
    sheet: sheetName,
    orientation: 'landscape',
    stickyRowsCount: 7,
    columns: NGCP_COLUMNS,
  };
}

/**
 * Build a supplementary reference sheet with WGS84 coordinates, PRS92 zones,
 * insulator lengths, headings, ROW corridor widths, and span bearings.
 */
function buildReferenceSheet(
  structures: Record<string, Structure>,
  spans: Record<string, Span>,
): Sheet<unknown> {
  const list = Object.values(structures).sort((a, b) => (a.no ?? 0) - (b.no ?? 0));
  const head = (v: string): Cell => headCell(v);
  // with corridor widths of the project's own, a table says which width it shows
  const widths = projectWidths();
  const own = Object.keys(spans).some((id) => widths.has(id));

  const data: SheetData = [
    [
      'No.', 'Structure type', 'Voltage', own ? 'Usual ROW of the voltage (±m)' : 'ROW (±m)', `Zone (${crsTitle()})`, 'Easting (m)', 'Northing (m)',
      'Latitude (°)', 'Longitude (°)', 'Ground elev. (m)', 'Height (m)', 'Insulator (m)',
      'Heading (°)', 'Line angle (°)', 'Connected to', 'Remarks',
    ].map(head),
    ...list.map((st): Row => {
      const def = DEF_BY_ID[st.defId];
      const c = projectSt(st);
      const ins = insulatorRange(st.defId, st.voltage) ? st.insLen ?? insulatorRange(st.defId, st.voltage)!.std : null;
      const ang = lineAngle(st, structures, spans);
      const remark = angleRemark(st, ang);
      const links = neighbours(st.id, spans)
        .map((n) => structures[n.other])
        .filter(Boolean)
        .sort((a, b) => (a.no ?? 0) - (b.no ?? 0))
        .map((o) => `${structureTag(o)} (${gridLine(st, o).length.toFixed(0)} m)`)
        .join(', ');
      const vSpec = VOLTAGES[st.voltage];
      return [
        strCell(structureTag(st), { align: 'left', fontWeight: 'bold' }),
        strCell(def.name, { align: 'left' }),
        strCell(def.voltages === 'any' ? '—' : vSpec.label),
        def.voltages === 'any' ? strCell('—') : numCell(vSpec.rowHalfWidthM, '0.0', { align: 'center' }),
        strCell(`${c.label}${c.outside ? ' (outside zone)' : ''}`),
        numCell(c.easting, '#,##0.000'),
        numCell(c.northing, '#,##0.000'),
        numCell(st.lat, '0.000000'),
        numCell(st.lng, '0.000000'),
        numCell(st.elev, '0.0'),
        numCell(structureHeight(st), '0.0'),
        ins == null ? strCell('—') : numCell(ins, '0.00'),
        numCell(st.rotation, '0.0'),
        ang == null ? strCell('—') : numCell(ang, '0.0', remark ? { textColor: '#B91C1C', fontWeight: 'bold' } : {}),
        strCell(links, { align: 'left' }),
        strCell(remark ?? '', { align: 'left', ...(remark ? { textColor: '#B91C1C', fontWeight: 'bold' } : {}) }),
      ];
    }),
  ];

  // Add a compact Spans summary table right below
  const spanList = Object.values(spans)
    .map((sp) => ({ sp, A: structures[sp.a], B: structures[sp.b] }))
    .filter((r) => r.A && r.B)
    .sort(
      (x, y) =>
        Math.min(x.A.no ?? 0, x.B.no ?? 0) - Math.min(y.A.no ?? 0, y.B.no ?? 0) ||
        Math.max(x.A.no ?? 0, x.B.no ?? 0) - Math.max(y.A.no ?? 0, y.B.no ?? 0),
    );
  if (spanList.length > 0) {
    data.push([], ['From', 'To', 'Voltage', own ? 'ROW (±m), or own widths seen from first to second structure' : 'ROW (±m)', 'Span length (m)', 'Bearing (°)'].map(head));
    for (const { sp, A, B } of spanList) {
      const [P, Q] = (A.no ?? 0) <= (B.no ?? 0) ? [A, B] : [B, A];
      const vSpec = VOLTAGES[sp.voltage];
      const text = own ? ownText([P.id, Q.id], [sp.id], spans, widths) : null;
      data.push([
        strCell(structureTag(P), { fontWeight: 'bold' }),
        strCell(structureTag(Q), { fontWeight: 'bold' }),
        strCell(vSpec.label),
        text ? strCell(text, { wrap: true }) : numCell(vSpec.rowHalfWidthM, '0.0', { align: 'center' }),
        numCell(gridLine(P, Q).length, '#,##0.0'),
        numCell(bearingDeg(P, Q), '0.0'),
      ]);
    }
  }

  return {
    data,
    sheet: 'Coordinates & Spans',
    orientation: 'landscape',
    stickyRowsCount: 1,
    columns: [
      { width: 12 }, { width: 32 }, { width: 10 }, { width: 10 }, { width: 14 },
      { width: 15 }, { width: 14 }, { width: 12 }, { width: 13 }, { width: 12 },
      { width: 10 }, { width: 11 }, { width: 10 }, { width: 11 }, { width: 36 }, { width: 38 },
    ],
  };
}

/** Access Roads sheet: one row per road with its classification, size and connections. */
function buildRoadSheet(roads: Record<string, Road>, structures: Record<string, Structure>): Sheet<unknown> {
  const head = (v: string): Cell => headCell(v);
  const data: SheetData = [
    ['Road ID', 'Road name', 'Classification', 'Width (m)', 'Length (m)', 'Start', 'End', 'Connected structures', 'Points', 'Remarks'].map(head),
  ];
  for (const r of Object.values(roads).sort((a, b) => a.no - b.no)) {
    const c = roadConnections(r, structures);
    data.push([
      strCell(roadId(r), { fontWeight: 'bold' }),
      strCell(r.name ?? '', { align: 'left' }),
      strCell(ROAD_STYLE[r.cls].label, { textColor: r.cls === 'existing' ? '#1E7B32' : r.cls === 'proposed' ? '#C05A00' : '#555555' }),
      numCell(r.widthM, '0.0'),
      numCell(pathLengthM(roadPath(r, structures)), '#,##0.00'),
      strCell(c.start ? structureTag(c.start) : '—'),
      strCell(c.end ? structureTag(c.end) : '—'),
      strCell(c.all.map((s) => structureTag(s)).join(', ') || '—', { align: 'left' }),
      numCell(r.pts.length, '0', { align: 'center' }),
      strCell(r.remarks ?? '', { align: 'left', wrap: true }),
    ]);
  }
  return {
    data, sheet: 'Access Roads', orientation: 'landscape', stickyRowsCount: 1,
    columns: [{ width: 10 }, { width: 28 }, { width: 22 }, { width: 10 }, { width: 12 }, { width: 10 }, { width: 10 }, { width: 28 }, { width: 8 }, { width: 40 }],
  };
}

/**
 * Build the complete workbook sheets array for `writeXlsxFile(...)`.
 * Exports each contiguous alignment chain as an NGCP Tower Schedule sheet with
 * live formulas, plus a Coordinates & Spans reference sheet.
 */
export function buildNgcpWorkbookSheets(
  project: string,
  structures: Record<string, Structure>,
  spans: Record<string, Span>,
  roads: Record<string, Road> = {},
  /** Quantities of line `k` of these, where the project has its own rules. */
  quantities: (routes: string[][], k: number) => LineQuantities | null = () => null,
): Sheet<unknown>[] {
  const chains = traceAlignmentChains(structures, spans);
  const usedNames = new Set<string>();
  const sheets: Sheet<unknown>[] = [];

  if (chains.length > 0) {
    const routes = chains.map((c) => c.structureIds.filter((id) => structures[id]));
    chains.forEach((ch, idx) => {
      const sts = ch.structureIds.map((id) => structures[id]).filter(Boolean);
      const vLabel = VOLTAGES[ch.voltage].label;
      const lineTitle =
        chains.length === 1
          ? `${project} - ${vLabel} LINE 1`
          : `${project} - LINE ${idx + 1} (${vLabel})`;
      const sheetName = sanitizeSheetName(
        chains.length === 1 ? 'Tower Schedule' : `Line ${idx + 1} (${vLabel})`,
        usedNames,
      );
      sheets.push(buildNgcpLineSheet(lineTitle, sheetName, sts, ch.voltage, true, quantities(routes, idx)));
    });
  } else {
    // Fallback when structures exist without spans yet
    const all = Object.values(structures).sort((a, b) => (a.no ?? 0) - (b.no ?? 0));
    const sheetName = sanitizeSheetName('Tower Schedule', usedNames);
    sheets.push(buildNgcpLineSheet(project, sheetName, all, null, false));
  }

  const refSheet = buildReferenceSheet(structures, spans);
  refSheet.sheet = sanitizeSheetName(refSheet.sheet ?? 'Coordinates & Spans', usedNames);
  sheets.push(refSheet);

  if (Object.keys(roads).length) {
    const rs = buildRoadSheet(roads, structures);
    rs.sheet = sanitizeSheetName('Access Roads', usedNames);
    sheets.push(rs);
  }

  return sheets;
}
