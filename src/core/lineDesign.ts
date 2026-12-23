import { groundClearance, VOLTAGES, VoltageId } from '../catalog/voltages';
import type { LL } from './geo';

// Design values of the lines in a project, as entered from the sag-tension design:
// how the wires hang and the clearances they must keep. Anything left out falls back
// to the standard value of the voltage class.

export interface WireDesign {
  /** Catenary constant H/w of the phase conductors (m). */
  C?: number;
  /** Catenary constant of the earth wire / OPGW (m). */
  gwC?: number;
  /** Ground clearance to keep below the lowest conductor (m). */
  clearance?: number;
}
export interface LineDesign {
  wires: Partial<Record<VoltageId, WireDesign>>;
  /** Minimum vertical gap to a crossing line, by its kV; 0 = no minimum set. */
  crossMin: Record<string, number>;
}

/** Another line that ours passes under or over, at a surveyed height. */
export interface Crossing extends LL {
  id: string;
  kv: number;
  /** Elevation of the crossing wire above sea level (m). */
  z: number;
  note?: string;
}

export const DEFAULT_CROSS_MIN: Record<string, number> = { '34.5': 0.8, '138': 2.34 };
/** A new project keeps 8.5 m below a 69 kV line; projects saved before this setting existed keep the class standard. */
export const EMPTY_DESIGN = (): LineDesign => ({ wires: { v69: { clearance: 8.5 } }, crossMin: { ...DEFAULT_CROSS_MIN } });

const pos = (v: unknown, max: number): number | undefined => (typeof v === 'number' && isFinite(v) && v > 0 && v <= max ? v : undefined);

export function readDesign(d: any): LineDesign {
  const out: LineDesign = { ...EMPTY_DESIGN(), wires: {} };
  for (const id of Object.keys(VOLTAGES) as VoltageId[]) {
    const w = d?.wires?.[id];
    if (!w) continue;
    const v: WireDesign = { C: pos(w.C, 20000), gwC: pos(w.gwC, 20000), clearance: pos(w.clearance, 50) };
    if (v.C || v.gwC || v.clearance) out.wires[id] = v;
  }
  if (d?.crossMin && typeof d.crossMin === 'object') {
    for (const [k, v] of Object.entries(d.crossMin)) if (Number(k) > 0 && typeof v === 'number' && isFinite(v) && v >= 0 && v <= 50) out.crossMin[k] = v;
  }
  return out;
}

export function readCrossings(d: any): Record<string, Crossing> {
  const out: Record<string, Crossing> = {};
  for (const c of Object.values<any>(d ?? {})) {
    if (!c || typeof c.id !== 'string' || ![c.lng, c.lat, c.z, c.kv].every((v) => typeof v === 'number' && isFinite(v))) continue;
    out[c.id] = { id: c.id, lng: c.lng, lat: c.lat, z: c.z, kv: c.kv, ...(typeof c.note === 'string' && c.note.trim() ? { note: c.note.trim().slice(0, 60) } : {}) };
  }
  return out;
}

// The current project's values (kept in step by the store), read by the wire calculations.
let active: LineDesign = EMPTY_DESIGN();
export const setActiveDesign = (d: LineDesign) => { active = d; };

export const conductorC = (v: VoltageId) => active.wires[v]?.C ?? VOLTAGES[v].catenaryC;
export const earthWireC = (v: VoltageId) => active.wires[v]?.gwC ?? VOLTAGES[v].catenaryC * 1.2;
/** Clearance the lowest conductor must keep above the ground (m). */
export const clearanceTarget = (v: VoltageId) => active.wires[v]?.clearance ?? groundClearance(VOLTAGES[v].kv);
/** Smallest allowed gap to a crossing line of this voltage (m), or null if none is set. */
export const crossingMin = (kv: number): number | null => active.crossMin[String(kv)] || null;
