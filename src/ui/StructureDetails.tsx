import { useState } from 'react';
import { DEF_BY_ID, heightScale, modelOf, structureHeight } from '../catalog/structures';
import { useStore } from '../core/store';
import { hasElev, sampleTerrain, surveyedElev } from '../core/terrain';
import type { AttachHeights, Structure } from '../core/types';
import { Row } from './Panels';
import './lineSettings.css';

// The design details of one structure (type code, height, wire heights, surveyed ground):
// the rules they must meet, shared with the Line settings table, and their section in the
// Properties panel.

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

/** A typed number: undefined when empty, null when it is not a number or out of range. */
export function readNum(s: string, min: number, max: number): number | null | undefined {
  if (!s.trim()) return undefined;
  const v = Number(s);
  return isFinite(v) && v >= min && v <= max ? v : null;
}

export function detailsDraft(st: Structure): DetailsDraft {
  return {
    typeCode: st.typeCode ?? '', heightM: text(st.heightM),
    gw: text(st.attach?.gw), top: text(st.attach?.top), mid: text(st.attach?.mid), low: text(st.attach?.low),
    // a survey left behind by a move does not count until it is taken over
    elev: surveyedElev(st) != null ? text(st.survey!.z) : '',
  };
}

/** A surveyed elevation at the structure's present place. An elevation of exactly 0 would mean "not read yet". */
const surveyAt = (st: Structure, z: number): Partial<Structure> => ({ survey: { z, lng: st.lng, lat: st.lat }, elev: z || 0.001 });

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
function modelAttach(st: Structure): AttachHeights {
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

/** Ground elevation as shown in the panel. */
export function elevText(st: Structure): React.ReactNode {
  const z = surveyedElev(st);
  if (z != null) return `${z.toFixed(2)} m surveyed`;
  return hasElev(st) ? `${st.elev.toFixed(0)} m` : <span className="bad">Not read yet</span>;
}

const m2 = (v: number) => String(+v.toFixed(2));

export function StructureDetails({ st }: { st: Structure }) {
  const moving = useStore((s) => s.movingId === st.id);
  const [draft, setDraft] = useState<DetailsDraft | null>(null);
  const [tried, setTried] = useState(false);
  const patch = (p: Partial<Structure>) => useStore.getState().patchStructure(st.id, p);
  const close = () => { setDraft(null); setTried(false); };

  if (draft && !moving) {
    const { patch: next, errors } = readDetails(st, draft);
    const hints = detailsHints(st, draft);
    const apply = () => {
      if (Object.keys(errors).length) return setTried(true);
      if (Object.keys(next).length) patch(next);
      close();
    };
    return (
      <div className="sd-edit" onKeyDown={(e) => {
        if (!(e.target instanceof HTMLInputElement)) return;
        if (e.key === 'Enter') apply();
        if (e.key === 'Escape') close();
      }}>
        {DETAIL_FIELDS.map((f, i) => (
          <div key={f.key}>
            <label title={f.title}>
              <span className="muted">{f.label}</span>
              <input
                autoFocus={i === 0} inputMode={f.key === 'typeCode' ? 'text' : 'decimal'} maxLength={f.key === 'typeCode' ? 40 : 12}
                placeholder={hints[f.key]} value={draft[f.key]} aria-invalid={tried && !!errors[f.key]}
                onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
              />
            </label>
            {tried && errors[f.key] && <p className="bad small">{errors[f.key]}</p>}
          </div>
        ))}
        <p className="muted small">Leave a field empty to use the value shown in it.</p>
        <div className="info-actions">
          <button className="primary" onClick={apply}>Apply</button>
          <button onClick={close}>Cancel</button>
        </div>
      </div>
    );
  }

  const a = st.attach ?? modelAttach(st);
  const left = st.survey && surveyedElev(st) == null ? st.survey : null;
  return (
    <>
      <Row k="Type code" v={st.typeCode ?? <span className="muted">Not set</span>} />
      <Row k="Height" v={`${st.heightM != null ? m2(st.heightM) : structureHeight(st).toFixed(1)} m`} />
      <Row k="OPGW height" v={`${m2(a.gw)} m`} />
      <Row k="Conductor heights" v={`${m2(a.top)} / ${m2(a.mid)} / ${m2(a.low)} m`} />
      <Row k="Ground elevation" v={elevText(st)} />
      {!moving && left && (
        <div className="sd-left">
          <span className="small">Surveyed elevation {left.z.toFixed(2)} m was taken at the old place</span>
          <span className="ins-ctl">
            <button onClick={() => patch(surveyAt(st, left.z))}>Use it here</button>
            <button onClick={() => patch({ survey: undefined })}>Remove it</button>
          </span>
        </div>
      )}
      {!moving && <div className="ins-note"><button className="link" onClick={() => setDraft(detailsDraft(st))}>Edit design details</button></div>}
    </>
  );
}
