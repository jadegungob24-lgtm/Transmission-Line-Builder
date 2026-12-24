import { DEF_BY_ID, defSupports, heightScale, insulatorRange, modelOf } from '../catalog/structures';
import { readNum } from '../ui/readNum';
import { hasElev, sampleTerrain, surveyedElev } from './terrain';
import type { AttachHeights, ListDetails, Structure } from './types';

// What may be typed for a structure, and what it changes. The Properties panel, the Line
// settings table, the tower schedule and the file import all go through these rules.

/** What is typed in the fields; empty = use the standard value. */
export type DetailsDraft = Record<'typeCode' | 'heightM' | keyof AttachHeights | 'elev', string>;
export type DetailsErrors = Partial<Record<keyof DetailsDraft, string>>;

export const DETAIL_FIELDS: { key: keyof DetailsDraft; label: string; title: string }[] = [
  { key: 'typeCode', label: 'Type code', title: 'Type code on the drawings' },
  { key: 'heightM', label: 'Height (m)', title: 'Total height above ground (m)' },
  { key: 'gw', label: 'OPGW (m)', title: 'OPGW attachment, height above ground (m)' },
  { key: 'top', label: 'Top (m)', title: 'Top conductor attachment, height above ground (m)' },
  { key: 'mid', label: 'Middle (m)', title: 'Middle conductor attachment, height above ground (m)' },
  { key: 'low', label: 'Bottom (m)', title: 'Bottom conductor attachment, height above ground (m)' },
  { key: 'elev', label: 'Ground elev. (m)', title: 'Surveyed ground elevation (m)' },
];
const WIRES = ['gw', 'top', 'mid', 'low'] as const;
const WIRE_NAME: Record<keyof AttachHeights, string> = { gw: 'OPGW', top: 'top wire', mid: 'middle wire', low: 'bottom wire' };

const text = (v: number | undefined) => (v == null ? '' : String(v));

export function detailsDraft(st: Structure): DetailsDraft {
  return {
    typeCode: st.typeCode ?? '', heightM: text(st.heightM),
    gw: text(st.attach?.gw), top: text(st.attach?.top), mid: text(st.attach?.mid), low: text(st.attach?.low),
    // a survey left behind by a move does not count until it is taken over
    elev: surveyedElev(st) != null ? text(st.survey!.z) : '',
  };
}

/** A surveyed elevation at the structure's present place. An elevation of exactly 0 would mean "not read yet". */
export const surveyAt = (st: Structure, z: number): Partial<Structure> => ({ survey: { z, lng: st.lng, lat: st.lat }, elev: z || 0.001 });

/** Check a draft: what to change on the structure, and what is wrong, field by field. Untouched values are left alone. */
export function readDetails(st: Structure, d: DetailsDraft): { patch: Partial<Structure>; errors: DetailsErrors } {
  const was = detailsDraft(st);
  const changed = (k: keyof DetailsDraft) => d[k].trim() !== was[k];
  const patch: Partial<Structure> = {};
  const errors: DetailsErrors = {};

  if (changed('typeCode')) patch.typeCode = d.typeCode.trim() || undefined;

  const wiresChanged = WIRES.some(changed);
  if (changed('heightM') || wiresChanged) {
    const h = readNum(d.heightM, 1, 300);
    if (h === null) errors.heightM = 'Enter a height from 1 to 300 m';
    else if (changed('heightM')) patch.heightM = h;

    const z = WIRES.map((k) => readNum(d[k], 0.01, 300));
    if (z.some((v) => v !== undefined)) {
      WIRES.forEach((k, i) => {
        const v = z[i];
        const above = z[i - 1];
        if (v === undefined) errors[k] = 'Enter all four wire heights, or none';
        else if (v === null) errors[k] = 'Enter a height above 0, up to 300 m';
        else if (above != null && v > above) errors[k] = `Must not be higher than the ${WIRE_NAME[WIRES[i - 1]]}`;
        else if (k === 'gw' && h != null && v > h) errors[k] = `Must not be higher than the structure (${h} m)`;
      });
    }
    if (wiresChanged) {
      const [gw, top, mid, low] = z;
      patch.attach = gw != null && top != null && mid != null && low != null ? { gw, top, mid, low } : undefined;
    }
  }

  if (changed('elev')) {
    const z = readNum(d.elev, -50, 3000);
    if (z === null) errors.elev = 'Enter an elevation from -50 to 3000 m';
    else if (z === undefined) patch.survey = undefined; // the terrain is then read again by itself
    else Object.assign(patch, surveyAt(st, z));
  }
  return { patch, errors };
}

/** Where the wires attach when no heights are entered. */
export function modelAttach(st: Structure): AttachHeights {
  const m = modelOf(st);
  const k = heightScale(st);
  const [top, mid, low] = m.circuits[0].map((p) => p.z * k).sort((a, b) => b - a);
  return { gw: Math.max(...m.groundWires.map((p) => p.z)) * k, top, mid, low };
}

/** The value used for each field while it is empty. */
export function detailsHints(st: Structure, d: DetailsDraft): DetailsDraft {
  const a = modelAttach({ ...st, heightM: readNum(d.heightM, 1, 300) ?? undefined });
  const ground = surveyedElev(st) == null && hasElev(st) ? st.elev : sampleTerrain(st);
  return {
    typeCode: DEF_BY_ID[st.defId].short, heightM: modelOf(st).height.toFixed(1),
    gw: a.gw.toFixed(1), top: a.top.toFixed(1), mid: a.mid.toFixed(1), low: a.low.toFixed(1),
    elev: ground != null ? ground.toFixed(2) : 'Terrain',
  };
}

// ------------------------------------------------------------------ type and insulators

/** Change of structure type; an insulator length the new type cannot have goes back to the standard. Null = not possible. */
export function typePatch(st: Structure, defId: string): Partial<Structure> | null {
  const def = DEF_BY_ID[defId];
  if (!def || def.role !== 'line' || DEF_BY_ID[st.defId].role !== 'line' || !defSupports(def, st.voltage)) return null;
  const range = insulatorRange(defId, st.voltage);
  const { insLen } = st;
  const keeps = insLen != null && range && insLen >= range.min - 1e-9 && insLen <= range.max + 1e-9;
  return { defId, insLen: keeps ? insLen : undefined };
}

/** A typed insulator length: what to change, or what is wrong with it. Empty = the standard length. */
export function readInsulator(st: Structure, text: string): { patch?: Partial<Structure>; error?: string } {
  const r = insulatorRange(st.defId, st.voltage);
  if (!r) return { error: 'This structure has no insulator strings' };
  const v = readNum(text, r.min - 1e-9, r.max + 1e-9);
  if (v === null) return { error: `Enter a length from ${r.min.toFixed(1)} to ${r.max.toFixed(1)} m` };
  if (v === undefined || Math.abs(v - r.std) < 0.005) return { patch: { insLen: undefined } };
  return { patch: { insLen: Math.round(v * 100) / 100 } };
}

// ------------------------------------------------------------------ structure list details

export const MAX_HW = 999;
const tidy = (list: ListDetails): Partial<Structure> => ({ list: Object.values(list).some((v) => v != null) ? list : undefined });

/** Change what the structure list says about a structure. */
export const listPatch = (st: Structure, p: Partial<ListDetails>): Partial<Structure> => tidy({ ...st.list, ...p });

/** Change hardware counts; undefined takes one away. */
export function setHw(st: Structure, change: Record<string, number | undefined>): Partial<Structure> {
  const hw = { ...st.list?.hw };
  for (const [k, v] of Object.entries(change)) if (v == null) delete hw[k]; else hw[k] = v;
  return listPatch(st, { hw: Object.keys(hw).length ? hw : undefined });
}
