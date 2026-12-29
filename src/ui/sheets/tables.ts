import { VOLTAGES } from '../../catalog/voltages';
import { bundleOf, chosenWire } from '../../core/criteria';
import { clearanceTarget, crossingName, DUTY_LABEL, gapNeed, LAND_USE_LABEL, LAND_USES, LineDesign, TowerType, useClearance, WireConstants } from '../../core/lineDesign';
import { sagConstants, SagWire } from '../../core/sagTension';
import { Content, SheetInfo, tableRows } from '../../core/sheetInfo';
import { STANDARDS } from '../../catalog/clearances';
import { chainage, Profile } from '../../network/profile';
import type { PlacedCrossing } from '../profile/draw';
import { zoneRuns } from '../profile/zones';

// The side tables a sheet writes by itself from the values set in the project, used
// only where the engineer has not typed a table.

/** The clearances this line is checked with. */
export function clearanceRows(profile: Profile, { crossMin, standard }: Pick<LineDesign, 'crossMin' | 'standard'>, crossings: PlacedCrossing[] = []): string[][] {
  const volts = [...new Set(profile.spans.map((s) => s.voltage))];
  // a standard has a value for every land use: only the ones along this line are printed
  const along = new Set(profile.spans.flatMap((s) => s.zones.map((z) => z.use)));
  const uses = standard ? LAND_USES.filter((u) => along.has(u)) : LAND_USES;
  const rows = volts.flatMap((v) => {
    const by = volts.length > 1 ? `, ${VOLTAGES[v].label}` : '';
    return [
      [`Ground clearance, ${VOLTAGES[v].label}`, `${clearanceTarget(v)} m`],
      ...uses.flatMap((u) => { const c = useClearance(v, u); return c == null ? [] : [[`${LAND_USE_LABEL[u]}${by}`, `${c} m`]]; }),
    ];
  });
  if (standard) rows.unshift(['Clearances from', STANDARDS[standard].label]);
  // zones that keep a clearance of their own
  const usual = new Map(profile.spans.flatMap((s) => s.zones.map((z) => [z.id, useClearance(s.voltage, z.use) ?? clearanceTarget(s.voltage)] as const)));
  for (const z of zoneRuns(profile, 1)) {
    if (z.need !== usual.get(z.id)) rows.push([`${LAND_USE_LABEL[z.use]}, ${chainage(z.x0)} to ${chainage(z.x1)}`, `${z.need} m`]);
  }
  // crossings that keep a minimum of their own
  const own = crossings.filter((c) => c.manual && c.min != null && c.minBy === 'own' && (standard || c.min !== gapNeed({ kv: VOLTAGES[profile.spans.find((s) => s.id === c.span)!.voltage].kv, gw: false }, { kv: c.kv, comm: c.comm, gw: false })?.m));
  const ownRows = own.map((c) => [`Minimum gap to the ${c.comm ? 'communication line' : crossingName(c)} at ${chainage(c.x)}`, `${c.min} m`]);
  if (standard) {
    // by both voltages: only the lines this one crosses are printed
    const seen = new Set<string>();
    for (const c of [...crossings].sort((a, b) => a.kv - b.kv)) {
      const v = profile.spans.find((s) => s.id === c.span)?.voltage;
      if (!v || own.includes(c)) continue;
      const name = `Minimum gap, ${volts.length > 1 ? `${VOLTAGES[v].label} ` : ''}conductors to a ${c.comm ? 'communication line' : crossingName(c)}`;
      if (!seen.has(name)) rows.push([name, `${gapNeed({ kv: VOLTAGES[v].kv, gw: false }, { kv: c.kv, comm: c.comm, gw: false })!.m} m`]);
      seen.add(name);
    }
    return [...rows, ...ownRows];
  }
  for (const [kv, m] of Object.entries(crossMin).sort(([a], [b]) => Number(a) - Number(b))) {
    if (m > 0) rows.push([`Minimum gap to a ${kv} kV line`, `${m} m`]);
  }
  return [...rows, ...ownRows];
}

export interface SideTable { id: Content; title: string; rows: string[][]; ruled: boolean; head?: boolean }
/** The tables beside the drawing, as far as they are shown and have rows. */
export function sideTables(info: SheetInfo, profile: Profile, design: LineDesign, crossings: PlacedCrossing[]): SideTable[] {
  // what the engineer typed always wins; without it the sheet lists the project's own values
  const typed = (s: string, own: () => string[][]) => { const rows = tableRows(s); return rows.length ? rows : own(); };
  const all: SideTable[] = [
    { id: 'conductor', title: 'CONDUCTOR DETAILS', rows: typed(info.conductor, () => conductorRows(profile, design)), ruled: true },
    { id: 'spotting', title: 'TOWER SPOTTING DATA', rows: typed(info.spotting, () => towerRows(design.towers)), ruled: true, head: true },
    { id: 'clearances', title: 'CLEARANCES', rows: typed(info.clearances, () => clearanceRows(profile, design, crossings)), ruled: false },
    { id: 'sag', title: 'SAG TEMPLATE DATA', rows: typed(info.sag, () => sagRows(profile, design)), ruled: false },
  ];
  return all.filter((s) => !info.hide?.includes(s.id) && s.rows.length > 0);
}

/** The voltages of a line that have a sag design, each with the ending its rows need to be told apart. */
function sagDesigns(profile: Profile, design: LineDesign) {
  const volts = [...new Set(profile.spans.map((s) => s.voltage))];
  return volts.flatMap((v) => { const d = design.sag[v]; return d ? [{ v, d, by: volts.length > 1 ? `, ${VOLTAGES[v].label}` : '' }] : []; });
}

/** The wires chosen from the library; without one, the wire data entered for the sag calculation. */
export function conductorRows(profile: Profile, design: LineDesign): string[][] {
  const volts = [...new Set(profile.spans.map((s) => s.voltage))];
  return volts.flatMap((v) => ([['Conductor', 'cond'], ['OPGW', 'gw']] as const).flatMap(([name, kind]) => {
    const chosen = chosenWire(design, v, kind);
    const w = chosen ?? design.sag[v]?.[kind];
    return w ? [
      [`${name}${volts.length > 1 ? `, ${VOLTAGES[v].label}` : ''}`, w.name ?? '-'],
      ...(chosen && kind === 'cond' ? [['Wires per phase', String(bundleOf(design, v))]] : []),
      ['Area', `${w.area} mm²`],
      ['Diameter', `${w.dia} mm`],
      ['Weight', `${w.weight} kg/m`],
      ['Modulus', `${w.modulus} kg/mm²`],
      ['Expansion', `${w.expansion.toExponential()} per °C`],
      ['Rated strength', `${w.strength} kg`],
    ] : [];
  }));
}

const tensionText = (w: SagWire) => (w.refBy === 'N' ? `${w.ref} N` : w.refBy === 'kg' ? `${w.ref} kg` : w.refBy === 'pct' ? `${w.ref}% of strength` : `H/w ${w.ref} m`);

/** The conditions of the sag calculation. */
export function sagRows(profile: Profile, design: LineDesign): string[][] {
  return sagDesigns(profile, design).flatMap(({ v, d, by }) => {
    // left out when the line uses other constants, typed by hand or set by section
    const c = sagConstants(d);
    const inUse = (keys: readonly (keyof WireConstants)[]) => !!c && keys.every((k) => c[k] != null && c[k] === design.wires[v]?.[k]);
    const constants = (name: string, keys: readonly (keyof WireConstants)[]) =>
      (inUse(keys) ? [[`${name} constant, hot / everyday / cold`, `${keys.map((k) => c![k]).join(' / ')} m`]] : []);
    return [
      [`Basic span${by}`, `${d.span} m`],
      ['Conductor tension', `${tensionText(d.cond)} at ${d.refT} °C`],
      ...(d.cond.core ? [['Experimental STACIR core', `${d.cond.core.coreN} N at ${d.refT} C`]] : []),
      ...(d.gw ? [['OPGW tension', `${tensionText(d.gw)} at ${d.refT} °C`]] : []),
      ['Hot / everyday / cold', `${d.hotT} / ${d.everydayT} / ${d.coldT} °C`],
      ['Wind', d.wind ? `${d.wind} kg/m² at ${d.windT} °C` : 'None'],
      ...(d.creep ? [['Permanent stretch', `${d.creep} °C`]] : []),
      ...constants('Conductor', ['hotC', 'C', 'coldC']),
      ...constants('OPGW', ['hotGwC', 'gwC', 'coldGwC']),
    ];
  });
}

/** The tower types with their limits; a column nobody filled in is left out. */
export function towerRows(towers: TowerType[]): string[][] {
  if (!towers.length) return [];
  const n = (v: number | undefined, unit = '') => (v == null ? '' : `${v}${unit}`);
  const two = (cond: number | undefined, gw: number | undefined) => (cond == null && gw == null ? '' : gw == null ? n(cond) : `${n(cond) || '-'} / ${gw}`);
  const angle = (t: TowerType) => (t.angleMin != null && t.angleMax != null ? `${t.angleMin}° to ${t.angleMax}°`
    : t.angleMax != null ? `up to ${t.angleMax}°` : t.angleMin != null ? `from ${t.angleMin}°` : '');
  const both = (k: 'weightGw' | 'upliftGw') => (towers.some((t) => t[k] != null) ? 'Cond. / OPGW ' : '');
  const cols: [string, (t: TowerType) => string][] = [
    ['Type', (t) => t.code],
    ['Voltage', (t) => (t.kv ? VOLTAGES[t.kv].label : '')],
    ['Project', (t) => t.project ?? ''],
    ['Duty', (t) => (t.duty ? DUTY_LABEL[t.duty] : '')],
    ['Configuration', (t) => t.config ?? ''],
    ['Use', (t) => t.use ?? ''],
    ['Line angle', angle],
    ['Wind span (m)', (t) => n(t.wind)],
    [`${both('weightGw')}Weight span (m)`.replace(/ W/, ' w'), (t) => two(t.weight, t.weightGw)],
    [`${both('upliftGw')}Uplift (m)`.replace(/ U/, ' u'), (t) => two(t.uplift, t.upliftGw)],
  ];
  const used = cols.filter(([, get], i) => !i || towers.some(get));
  return [used.map(([head]) => head), ...towers.map((t) => used.map(([, get]) => get(t) || '-'))];
}
