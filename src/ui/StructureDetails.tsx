import { useMemo, useState } from 'react';
import { canExtend, structureHeight } from '../catalog/structures';
import { extensionText, riseOf } from '../core/extensions';
import { DETAIL_FIELDS, detailsDraft, DetailsDraft, detailsHints, isNote, modelAttach, readDetails, surveyAt } from '../core/structureEdits';
import { useStore } from '../core/store';
import { hasElev, surveyedElev } from '../core/terrain';
import type { Structure } from '../core/types';
import { Row } from './Panels';
import { CellField } from './PropFields';
import { savePlan, countWritten } from './schedule/edits';
import './lineSettings.css';
export { readNum } from './readNum';
export { DETAIL_FIELDS, detailsDraft, detailsHints, readDetails } from '../core/structureEdits';
export type { DetailsDraft, DetailsErrors } from '../core/structureEdits';

// The design details of one structure (type code, height, wire heights, surveyed ground):
// the rules they must meet, shared with the Line settings table, and their section in the
// Properties panel.

/** Ground elevation as shown in the panel. */
export function elevText(st: Structure): React.ReactNode {
  const z = surveyedElev(st);
  if (z != null) return `${z.toFixed(2)} m surveyed`;
  return hasElev(st) ? `${st.elev.toFixed(0)} m` : <span className="bad">Not read yet</span>;
}

const WIRE_FIELDS = DETAIL_FIELDS.filter((f) => f.key !== 'typeCode' && f.key !== 'heightM' && f.key !== 'elev');
const m2 = (v: number) => String(+v.toFixed(2));

/** Extensions that are written down but do not raise the tower, and the way to make them count. */
export function ExtensionNote({ st }: { st: Structure }) {
  if (!canExtend(st.defId)) return null;
  if ((['body', 0, 1, 2, 3] as const).some((w) => isNote(st, w))) return <p className="muted small pf-note">One of the extensions is not a length, so they do not change the height.</p>;
  const w = countWritten(st);
  if (!w) return null;
  if ('error' in w) return <div className="sd-left"><span className="small">These extensions are only notes for this tower. {w.error}.</span></div>;
  const total = st.heightM != null;
  const will = total && st.attach ? `The typed height of ${m2(st.heightM!)} m and the typed wire heights stay as they are, because they are totals.`
    : total ? `The typed height of ${m2(st.heightM!)} m stays as it is, because it is a total. The wire heights are worked out again.`
      : !w.rise ? 'The height will not change, because the shortest leg has no extension.'
        : `The tower will rise by ${m2(w.rise)} m.${st.attach ? ' The typed wire heights stay as they are, because they are totals.' : ''}`;
  return (
    <div className="sd-left">
      <span className="small">These extensions are only notes for this tower. If you use them: {will}</span>
      <span className="ins-ctl"><button onClick={() => savePlan({ patches: { [st.id]: w.patch }, refused: [], changed: 1 })}>Use them for the height</button></span>
    </div>
  );
}

export function StructureDetails({ st }: { st: Structure }) {
  const moving = useStore((s) => s.movingId === st.id);
  const [draft, setDraft] = useState<DetailsDraft | null>(null);
  const [tried, setTried] = useState(false);
  const ids = useMemo(() => [st.id], [st.id]);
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
        {WIRE_FIELDS.map((f, i) => (
          <div key={f.key}>
            <label title={f.title}>
              <span className="muted">{f.label}</span>
              <input
                autoFocus={i === 0} inputMode="decimal" maxLength={12}
                placeholder={hints[f.key]} value={draft[f.key]} aria-invalid={tried && !!errors[f.key]}
                onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
              />
            </label>
            {tried && errors[f.key] && <p className="bad small">{errors[f.key]}</p>}
          </div>
        ))}
        <p className="muted small">Enter all four, or leave all empty to use the values shown.</p>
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
      {moving ? (
        <>
          <Row k="Type code" v={st.typeCode ?? <span className="muted">Not set</span>} />
          <Row k="Height" v={`${st.heightM != null ? m2(st.heightM) : structureHeight(st).toFixed(1)} m`} />
          <Row k="Ground elevation" v={elevText(st)} />
        </>
      ) : (
        <>
          <CellField ids={ids} col="typeCode" label="Type code" staged />
          <CellField ids={ids} col="height" staged />
          <CellField ids={ids} col="elev" staged />
          <p className="muted small pf-note">{surveyedElev(st) != null ? 'Surveyed ground elevation' : hasElev(st) ? 'Ground elevation read from the terrain. Type a surveyed one to replace it' : 'The ground elevation is not read yet'}</p>
        </>
      )}
      {st.ext && canExtend(st.defId) && (
        <Row calc title="The height above already contains them. Legs count by the shortest one" k="Extensions" v={`${extensionText(st.ext)}. They ${riseOf(st.ext) ? `raise the tower by ${m2(riseOf(st.ext))} m` : 'do not raise the tower'}`} />
      )}
      <Row k="OPGW height" v={`${m2(a.gw)} m`} />
      <Row k="Conductor heights" v={`${m2(a.top)} / ${m2(a.mid)} / ${m2(a.low)} m`} />
      {!moving && left && (
        <div className="sd-left">
          <span className="small">Surveyed elevation {left.z.toFixed(2)} m was taken at the old place</span>
          <span className="ins-ctl">
            <button onClick={() => patch(surveyAt(st, left.z))}>Use it here</button>
            <button onClick={() => patch({ survey: undefined })}>Remove it</button>
          </span>
        </div>
      )}
      {!moving && <div className="ins-note"><button className="link" onClick={() => setDraft(detailsDraft(st))}>Edit wire heights</button></div>}
    </>
  );
}
