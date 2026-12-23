import { VOLTAGES } from '../../catalog/voltages';
import { clearanceTarget, LAND_USE_LABEL, LAND_USES, LineDesign, TowerType, useClearance } from '../../core/lineDesign';
import { chainage, Profile } from '../../network/profile';
import { zoneRuns } from '../profile/zones';

// The side tables a sheet writes by itself from the values set in the project, used
// only where the engineer has not typed a table.

/** The clearances this line is checked with. */
export function clearanceRows(profile: Profile, crossMin: LineDesign['crossMin']): string[][] {
  const volts = [...new Set(profile.spans.map((s) => s.voltage))];
  const rows = volts.flatMap((v) => {
    const by = volts.length > 1 ? `, ${VOLTAGES[v].label}` : '';
    return [
      [`Ground clearance, ${VOLTAGES[v].label}`, `${clearanceTarget(v)} m`],
      ...LAND_USES.flatMap((u) => { const c = useClearance(v, u); return c == null ? [] : [[`${LAND_USE_LABEL[u]}${by}`, `${c} m`]]; }),
    ];
  });
  // zones that keep a clearance of their own
  const usual = new Map(profile.spans.flatMap((s) => s.zones.map((z) => [z.id, useClearance(s.voltage, z.use) ?? clearanceTarget(s.voltage)] as const)));
  for (const z of zoneRuns(profile, 1)) {
    if (z.need !== usual.get(z.id)) rows.push([`${LAND_USE_LABEL[z.use]}, ${chainage(z.x0)} to ${chainage(z.x1)}`, `${z.need} m`]);
  }
  for (const [kv, m] of Object.entries(crossMin).sort(([a], [b]) => Number(a) - Number(b))) {
    if (m > 0) rows.push([`Minimum gap to a ${kv} kV line`, `${m} m`]);
  }
  return rows;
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
