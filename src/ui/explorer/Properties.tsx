import { useEffect, useMemo, useRef } from 'react';
import { DEF_BY_ID } from '../../catalog/structures';
import { VOLTAGES } from '../../catalog/voltages';
import { conductorName } from '../../core/criteria';
import { gridLine } from '../../core/crs';
import { MAX_FOLDER_NAME } from '../../core/explorer';
import { currentTree, findItem, objectsOf, TreeNode } from '../../core/explorerTree';
import type { LL } from '../../core/geo';
import { crossingName, LAND_USE_LABEL } from '../../core/lineDesign';
import { fmtRoadLen, pathLengthM } from '../../core/roads';
import { ownText } from '../../core/row';
import { selectedKeys, structureTag, useStore } from '../../core/store';
import { nearestOnSpan } from '../../network/crossings';
import { NOTE_LABEL } from '../../network/lineNotes';
import { chainage } from '../../network/profile';
import { Row } from '../Panels';
import { SpanFields } from '../PropFields';
import { PropSection } from '../PropSection';
import { RoadProps, TextField } from '../RoadPanel';
import { useShallow } from 'zustand/react/shallow';
import { ask, canDelete, canMove, countWords, deleteWord, maxName, ownName, parentsOf, remove, rename, renameProblem, shownOf, toggleShown, zoomTo } from './actions';
import { Icon } from '../Icons';

// Properties of what is selected in the Project Explorer and has no panel of its own.
// Everything shown is what the project already stores.

/** The tree's nodes for everything that is selected. */
export function useSelectedNodes(): TreeNode[] {
  const tree = useStore(() => currentTree());
  const { selected, multi, roadSel, pick, picks } = useStore(useShallow((s) => ({ selected: s.selected, multi: s.multi, roadSel: s.roadSel, pick: s.pick, picks: s.picks })));
  return useMemo(() => selectedKeys({ selected, multi, roadSel, pick, picks }).flatMap((k) => tree.byKey.get(k) ?? []), [tree, selected, multi, roadSel, pick, picks]);
}

/** Shown above any properties when what is selected is not on the map. */
export function HiddenNote() {
  const nodes = useSelectedNodes();
  const vis = shownOf(nodes);
  if (!vis || vis === 'all') return null;
  return (
    <p className="xt-hidden" role="status">{vis === 'none' ? 'Hidden on the map.' : 'Partly hidden on the map.'} <button className="link" onClick={() => toggleShown(nodes)}>{vis === 'none' ? 'Show' : 'Show all'}</button></p>
  );
}

const deg = (v: number) => v.toFixed(6);
const Coord = ({ k, p }: { k: string; p: LL }) => <Row k={k} v={`${deg(p.lat)}, ${deg(p.lng)}`} />;

/** A colour box that saves once, when the colour is settled. */
function Color({ label, value, onSave }: { label: string; value: string; onSave: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const save = useRef(onSave);
  save.current = onSave;
  useEffect(() => {
    const el = ref.current!;
    const done = () => save.current(el.value);
    el.addEventListener('change', done);
    return () => el.removeEventListener('change', done);
  }, []);
  useEffect(() => { ref.current!.value = value; }, [value]);
  return <label className="row xt-prop"><span className="muted">{label}</span><input ref={ref} type="color" defaultValue={value} /></label>;
}

function NameField({ n }: { n: TreeNode }) {
  const own = ownName(n);
  return (
    <label className="xt-prop-name"><span className="muted">Name</span>
      <TextField key={`${n.key}|${own}`} value={own} placeholder={own ? undefined : n.name} max={n.kind === 'folder' ? MAX_FOLDER_NAME : maxName(n)} onSave={(v) => { if (!renameProblem(n, v)) rename(n, v); }} />
    </label>
  );
}

const TYPE: Record<string, string> = { folder: 'Folder', group: 'Group', line: 'Transmission line', drawing: 'Drawing', pin: 'Pin', path: 'Line', area: 'Area', crossing: 'Line crossing', zone: 'Land use', note: 'Note along the line' };

export function ExplorerProperties({ empty }: { empty: React.ReactNode }) {
  const roadSel = useStore((s) => (s.roadSel ? s.roads[s.roadSel] : undefined));
  const pick = useStore((s) => s.pick);
  const tree = useStore(() => currentTree());
  const several = useSelectedNodes();
  const n = pick ? tree.byKey.get(pick) : several[0];
  const close = <button className="x" onClick={() => useStore.getState().choose(null)} title="Close" aria-label="Close"><Icon name="close" /></button>;
  if (roadSel) return <div className="info panel"><div className="info-head"><b>Access road</b>{close}</div><RoadProps sel={roadSel} /></div>;
  if (several.length > 1) return <SeveralProperties nodes={several} close={close} />;
  if (!n) return <>{empty}</>;
  return (
    <div className="info panel">
      <div className="info-head"><b>{TYPE[n.kind] ?? 'Object'}</b>{close}</div>
      <div className="info-actions act-grid">
        {n.count > 0 && <button onClick={() => zoomTo([n])}>Zoom to</button>}
        {shownOf([n]) && <button onClick={() => toggleShown([n])}>{shownOf([n]) === 'all' ? 'Hide' : shownOf([n]) === 'some' ? 'Show all' : 'Show'}</button>}
        {(n.kind !== 'group' || n.file) && <button className="danger" onClick={() => remove([n])}>{deleteWord([n])}</button>}
      </div>
      {n.kind === 'group' ? <Row k="Name" v={n.name} /> : <NameField n={n} />}
      <Facts n={n} />
    </div>
  );
}

const LISTED = 30;
/** Several objects of any kind: what they are, and what can be done to all of them. */
function SeveralProperties({ nodes, close }: { nodes: TreeNode[]; close: React.ReactNode }) {
  const vis = shownOf(nodes);
  const objects = [...new Set(nodes.flatMap(objectsOf))];
  return (
    <div className="info panel">
      <div className="info-head"><b>{nodes.length.toLocaleString()} selected</b>{close}</div>
      <div className="info-actions act-grid">
        <button onClick={() => zoomTo(nodes)}>Zoom to</button>
        {vis && <button onClick={() => toggleShown(nodes)}>{vis === 'all' ? 'Hide' : vis === 'some' ? 'Show all' : 'Show'}</button>}
        {nodes.every(canMove) && <button onClick={() => ask('move', nodes)}>Move to folder…</button>}
        {nodes.every(canDelete) && <button className="danger" onClick={() => remove(nodes)}>{deleteWord(nodes)}</button>}
      </div>
      <Row k="Together" v={countWords(objects) || 'Nothing yet'} />
      <div className="multi-tags">
        {nodes.slice(0, LISTED).map((n) => (
          <button key={n.key} onClick={() => useStore.getState().toggleKey(n.key)} title="Take out of the selection">{n.name} <span className="muted"><Icon name="close" /></span></button>
        ))}
        {nodes.length > LISTED && <span className="muted small">and {(nodes.length - LISTED).toLocaleString()} more</span>}
      </div>
      {nodes.every((n) => n.kind === 'span') && <PropSection id="multi-span" title={`Change all ${nodes.length}`}><SpanFields ids={nodes.map((n) => n.key.slice(2))} /></PropSection>}
      <p className="muted small">In the Project Explorer: Ctrl+click adds or takes out one, Shift+click selects up to there.</p>
    </div>
  );
}

function Facts({ n }: { n: TreeNode }) {
  const s = useStore();
  const id = n.key.slice(2);
  /** The span an object along the line belongs to, to open its profile. */
  const near = useMemo(() => {
    const p = n.kind === 'crossing' ? s.crossings[id] : n.kind === 'zone' ? s.zones[id]?.a : n.kind === 'note' ? s.notes[id]?.a : undefined;
    let best: { id: string; d: number } | null = null;
    if (p) for (const sp of Object.values(s.spans)) {
      const A = s.structures[sp.a];
      const B = s.structures[sp.b];
      if (!A || !B) continue;
      const { d } = nearestOnSpan(A, B, p);
      if (!best || d < best.d) best = { id: sp.id, d };
    }
    return best;
  }, [n, s.spans, s.structures]); // eslint-disable-line react-hooks/exhaustive-deps
  const profile = (span: string, text: string) => <div className="info-actions"><button onClick={() => s.set({ profileOf: { kind: 'span', id: span } })}>{text}</button></div>;
  const inProfile = near && profile(near.id, 'Edit in plan and profile');

  if (n.kind === 'line') {
    const sts = n.route!.map((q) => s.structures[q]).filter(Boolean);
    if (sts.length < 2) return null;
    const lens = sts.slice(1).map((b, i) => gridLine(sts[i], b).length);
    const length = lens.reduce((a, b) => a + b, 0);
    const types = new Map<string, number>();
    for (const st of new Set(sts)) { const t = st.typeCode ?? DEF_BY_ID[st.defId].short; types.set(t, (types.get(t) ?? 0) + 1); }
    const v = VOLTAGES[s.spans[n.spans![0]]?.voltage];
    const own = ownText(n.route!, n.spans!, s.spans);
    return (
      <>
        {v && <Row k="Voltage class" v={<span className="v-badge" style={{ background: v.color, color: v.textColor }}>{v.label}</span>} />}
        <Row k="From" v={structureTag(sts[0])} />
        <Row k="To" v={structureTag(sts[sts.length - 1])} />
        <Row k="Stations" v={`${chainage(0)} to ${chainage(length, 1)}`} />
        <Row calc k="Route length" v={`${length.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m`} title="Sum of the spans" />
        <Row calc k="Structures" v={String(new Set(n.route).size)} />
        {[...types].map(([t, q]) => <Row calc key={t} k={<span className="pf-sub">{t}</span>} v={`× ${q}`} />)}
        <Row calc k="Spans" v={String(n.spans!.length)} />
        <Row calc k="Shortest / longest span" v={`${Math.min(...lens).toFixed(1)} / ${Math.max(...lens).toFixed(1)} m`} />
        <Row calc k="Average span" v={`${(length / lens.length).toFixed(1)} m`} />
        {v && <Row k="Conductor" v={conductorName(s.design, v.id)} title="The one chosen in the wire library, or else the usual one of its voltage class" />}
        {own && <Row k="Corridor" v={own} title={`From the centerline, seen going from ${structureTag(sts[0])} to ${structureTag(sts[sts.length - 1])}. Widths entered for this project`} />}
        {v && !own && <Row k="ROW corridor" v={`±${v.rowHalfWidthM} m from CL (${v.rowHalfWidthM * 2} m total)`} title="Right-of-way width of its voltage class" />}
        {v && <Row k="Colour" v={<><i className="cl-dot" style={{ background: v.color }} />set by the voltage class</>} />}
        {profile(n.spans![0], 'Plan and profile')}
      </>
    );
  }
  if (n.children) {
    const where = parentsOf(n).reverse().map((k) => currentTree().byKey.get(k)?.name).join(' / ');
    return <><Row k="Contains" v={countWords(objectsOf(n)) || 'Nothing yet'} />{where && <Row k="In" v={where} />}</>;
  }
  if (n.key[0] === 'i') {
    const f = findItem(s.overlays, id);
    if (!f) return null;
    const { it, o } = f;
    const line = (it.kind === 'line' ? it.coords : it.kind === 'area' ? (it.coords as number[][][])[0] : []) as number[][];
    const len = line.length > 1 ? fmtRoadLen(pathLengthM([...line, ...(it.kind === 'area' ? [line[0]] : [])].map(([lng, lat]) => ({ lng, lat })))) : '';
    return (
      <>
        <Row k="Drawing" v={o.name} />
        {it.kind === 'pin' ? (
          <>
            <Coord k="Lat, long" p={{ lng: (it.coords as number[])[0], lat: (it.coords as number[])[1] }} />
            <Color label="Pin colour" value={it.pinColor} onSave={(pinColor) => s.patchItem(id, { pinColor })} />
          </>
        ) : (
          <>
            <Row k={it.kind === 'area' ? 'Perimeter' : 'Length'} v={len} />
            <Row k="Points" v={String(line.length)} />
            <Color label={it.kind === 'area' ? 'Outline colour' : 'Line colour'} value={it.color} onSave={(color) => s.patchItem(id, { color })} />
            <label className="row xt-prop"><span className="muted">Line width</span>
              <select value={it.width} onChange={(e) => s.patchItem(id, { width: +e.target.value })}>
                {[...new Set([1, 2, 3, 4, 5, 6, 8, 10, 12, it.width])].sort((a, b) => a - b).map((w) => <option key={w} value={w}>{+w.toFixed(1)} px</option>)}
              </select>
            </label>
            {it.kind === 'area' && it.fill && <Color label="Fill colour" value={it.fillColor} onSave={(fillColor) => s.patchItem(id, { fillColor })} />}
          </>
        )}
      </>
    );
  }
  if (n.kind === 'crossing' && s.crossings[id]) {
    const c = s.crossings[id];
    return <>{c.comm ? <Row k="Type" v={crossingName(c)} /> : <Row k="Voltage" v={`${c.kv} kV`} />}{c.min != null && <Row k="Own minimum gap" v={`${c.min} m`} />}<Row k="Wire elevation" v={`${c.z.toFixed(2)} m`} /><Coord k="Lat, long" p={c} />{inProfile}</>;
  }
  if (n.kind === 'zone' && s.zones[id]) {
    const z = s.zones[id];
    return <><Row k="Land use" v={LAND_USE_LABEL[z.use]} />{z.clearance != null && <Row k="Own clearance" v={`${z.clearance} m`} />}<Coord k="Starts" p={z.a} /><Coord k="Ends" p={z.b} /><p className="muted small">Shown in the plan and profile, not on the map.</p>{inProfile}</>;
  }
  if (n.kind === 'note' && s.notes[id]) {
    const q = s.notes[id];
    const st = q.st ? s.structures[q.st] : undefined;
    const span = st && Object.values(s.spans).find((c) => c.a === st.id || c.b === st.id);
    return (
      <>
        <Row k="Kind" v={NOTE_LABEL[q.kind]} />
        {q.a && <Coord k={q.b ? 'Starts' : 'Lat, long'} p={q.a} />}
        {q.b && <Coord k="Ends" p={q.b} />}
        {q.height != null && <Row k="Height" v={`${q.height} m`} />}
        {st && <Row k="Goes on from" v={structureTag(st)} />}
        {q.length != null && <Row k="Length" v={fmtRoadLen(q.length)} />}
        <p className="muted small">Shown in the plan and profile, not on the map.</p>
        {inProfile || (span && profile(span.id, 'Edit in plan and profile'))}
      </>
    );
  }
  return null;
}
