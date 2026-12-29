import { canExtend, DEF_BY_ID, defSupports, heightScale, insulatorRange, modelOf } from '../catalog/structures';
import { Extension, extensionOfTexts, MAX_BODY, MAX_LEG, readLength, riseOf } from './extensions';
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
    const rise = canExtend(st.defId) ? riseOf(st.ext) : 0;
    if (h === null) errors.heightM = 'Enter a height from 1 to 300 m';
    else if (h != null && rise && h < rise + 1) errors.heightM = `The extensions alone are ${rise} m. The total height has to be more`;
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
    typeCode: DEF_BY_ID[st.defId].short, heightM: modelOf({ ...st, heightM: undefined }).height.toFixed(1),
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
  return { defId, insLen: keeps ? insLen : undefined, ...(st.ext && !canExtend(defId) ? extensionPatch(st, undefined) : {}) };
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

// ------------------------------------------------------------------ extensions

/** The extensions a structure stands on now, for the heights typed with them: the ones that count, else those in its list texts. */
const under = (st: Structure) => st.ext ?? extensionOfTexts(st.list) ?? undefined;

/**
 * Give a structure other extensions. Heights that were typed are totals, so they go up or down by the
 * difference; heights that were not typed follow the model by themselves.
 */
export function extensionPatch(st: Structure, ext: Extension | undefined): Partial<Structure> {
  if (!ext && !st.ext) return {};
  const by = riseOf(ext) - riseOf(under(st));
  const up = (v: number) => Math.round((v + by) * 1000) / 1000;
  const a = st.attach;
  return {
    ext,
    ...(st.heightM != null && by ? { heightM: up(st.heightM) } : {}),
    ...(a && by ? { attach: { gw: up(a.gw), top: up(a.top), mid: up(a.mid), low: up(a.low) } } : {}),
  };
}

/** The extensions written in the list of a structure that do not count yet; null = none, or not readable. */
export const unusedExtension = (st: Structure): Extension | null => (!st.ext && canExtend(st.defId) ? extensionOfTexts(st.list) ?? null : null);

/** Is there an extension text that is only a note, because it cannot be read as a length? */
export const isNote = (st: Structure, which: 'body' | 0 | 1 | 2 | 3): boolean =>
  readLength(which === 'body' ? st.list?.body : st.list?.legs?.[which], which === 'body' ? MAX_BODY : MAX_LEG) == null;

/**
 * A typed body or leg extension: the text is kept as written for the Structure List, and its length raises
 * the tower. When any of the texts is not a length, all of them are notes and the tower stands at its basic height.
 */
export function readExtensionText(st: Structure, which: 'body' | 0 | 1 | 2 | 3, typed: string): { patch?: Partial<Structure>; error?: string } {
  const v = typed.trim();
  const max = which === 'body' ? 30 : 20;
  if (v.length > max) return { error: `Use up to ${max} characters` };
  const legs = [0, 1, 2, 3].map((k) => (k === which ? v : st.list?.legs?.[k] ?? '')) as [string, string, string, string];
  const texts: Partial<ListDetails> = which === 'body' ? { body: v || undefined } : { legs: legs.some(Boolean) ? legs : undefined };
  const words = listPatch(st, texts);
  // the same text again changes nothing, so a file that comes back does not raise towers saved with notes only
  if (v === ((which === 'body' ? st.list?.body : st.list?.legs?.[which]) ?? '') || !canExtend(st.defId)) return { patch: words };
  const patch = extensionPatch(st, extensionOfTexts({ ...st.list, ...texts }) ?? undefined);
  const top = patch.heightM ?? modelOf({ ...st, ...patch }).height;
  if (top > 300) return { error: 'The tower would be higher than 300 m' };
  if (patch.heightM != null && patch.heightM < riseOf(patch.ext) + 1) return { error: `The total height ${patch.heightM} m would be less than the extensions` };
  if (patch.attach && patch.attach.low <= 0) return { error: 'The bottom wire would be below the ground' };
  return { patch: { ...words, ...patch } };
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
