import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Area, AREA_LABEL, AreaKind } from '../core/planning';
import { newId, structureTag, useStore } from '../core/store';
import { useDraw } from '../map/drawTools';
import { flyToBounds } from '../map/navigation';
import { runtime } from '../map/runtime';
import { ringBox } from '../network/areas';
import { lineIndex } from '../network/checks';
import { trackLines } from '../network/corridor';
import { chainage } from '../network/profile';
import { closedShapes, MAX_AREAS, NAME_MAX, REASON_MAX, RingRead, stretchRing } from './areaDraft';
import { stationOf, WIDTH_MAX } from './corridorDraft';
import { Icon } from './Icons';
import { setLayout, showMap } from './layout';
import { Modal } from './Modal';
import { readNum } from './readNum';
import './lineSettings.css';
import './land.css';

// Areas where no structure may stand, where one costs more, or where one is needed. The list is
// changed here and saved together; an outline comes from a closed shape or from a stretch of a line.

const KINDS = Object.keys(AREA_LABEL) as AreaKind[];
const MEANS: Record<AreaKind, string> = {
  no: 'a structure inside fails the check, and none can be placed there on the map',
  cost: 'a structure may stand there, with a warning',
  must: 'a warning until a structure stands inside',
};

/** The shape just drawn for a new area; the window takes it when it opens. */
let drawn: string | null = null;
let stopWaiting: (() => void) | null = null;
/** Close the window, let an area be drawn on the map, and come back with it. */
function drawArea() {
  stopWaiting?.();
  const s0 = useStore.getState();
  const had = new Set(s0.overlays.flatMap((o) => o.items.map((it) => it.id)));
  useDraw.setState({ mode: 'area' });
  setLayout({ dialog: null });
  s0.setTool('draw');
  showMap();
  const off = useStore.subscribe((s, p) => {
    if (s.projectId !== s0.projectId || s.tool !== 'draw') return stopWaiting?.();
    if (s.overlays === p.overlays) return;
    const it = s.overlays.find((o) => o.drawn)?.items.find((q) => q.kind === 'area' && !had.has(q.id));
    if (!it) return;
    stopWaiting?.();
    drawn = it.id ?? null;
    // after the drawing tool has finished with the shape
    window.setTimeout(() => { useStore.getState().setTool('select'); setLayout({ dialog: 'areas' }); });
  });
  stopWaiting = () => { off(); stopWaiting = null; };
}

export function Areas() {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const addBtn = useRef<HTMLButtonElement>(null);
  const [now] = useState(() => {
    const s = useStore.getState();
    const { lines } = lineIndex({ structures: s.structures, spans: s.spans, meta: s.explorer.lines });
    return { projectId: s.projectId, structures: s.structures, spans: s.spans, areas: s.design.areas ?? [], tracks: trackLines(s.structures, s.spans), names: new Map(lines.map((l) => [l.first, l.name])), shapes: closedShapes(s.overlays) };
  });
  const fresh = (name: string, ring: Area['ring']): Area => ({ id: newId('q'), kind: 'no', name: name.slice(0, NAME_MAX), ring });
  const [start] = useState(() => { const q = now.shapes.find((x) => x.id === drawn); return q ? { ...q, area: 'ring' in q.read && now.areas.length < MAX_AREAS ? fresh(q.name, q.read.ring) : null } : null; });
  const [rows, setRows] = useState<Area[]>(() => [...now.areas, ...(start?.area ? [start.area] : [])]);
  const [tried, setTried] = useState(0);
  const [focus, setFocus] = useState(start?.area?.id ?? '');
  const [shape, setShape] = useState('');
  const [by, setBy] = useState({ line: now.tracks[0]?.first ?? '', from: '', to: '', left: '', right: '' });
  const [note, setNote] = useState<{ text: string; bad?: boolean; of: 'shape' | 'line' } | null>(() => (start && 'error' in start.read ? { text: `The drawn shape cannot be used: ${start.read.error}.`, bad: true, of: 'shape' } : null));
  useEffect(() => { drawn = null; }, []);
  useEffect(() => { if (tried) box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [tried]);

  const changed = JSON.stringify(rows) !== JSON.stringify(now.areas);
  const wrong = rows.some((a) => !a.name.trim());
  const full = rows.length >= MAX_AREAS;
  const drawings = useMemo(() => [...new Set(now.shapes.map((q) => q.drawing))], [now]);
  const track = now.tracks.find((t) => t.first === by.line);
  const tag = (st: string) => structureTag(now.structures[st]);

  const close = () => setLayout({ dialog: null });
  const leave = () => { if (!changed || confirm('Close without saving the restricted areas?')) close(); };
  /** True when it was saved, or there was nothing to save. */
  const store = (): boolean => {
    if (wrong) { setTried((n) => n + 1); return false; }
    const s = useStore.getState();
    // another project was opened behind the window: these are not its values
    if (s.projectId !== now.projectId) { alert('Another project was opened in the meantime, so nothing was saved.'); close(); return false; }
    if (changed) {
      const { areas: _was, ...rest } = s.design;
      const areas = rows.map(({ reason, ...a }): Area => ({ ...a, name: a.name.trim(), ...(reason?.trim() ? { reason: reason.trim() } : {}) }));
      s.setDesign(areas.length ? { ...rest, areas } : rest);
    }
    return true;
  };
  const edit = (a: Area, p: Partial<Area>) => setRows(rows.map((q) => (q.id === a.id ? { ...q, ...p } : q)));
  const remove = (a: Area) => { setRows(rows.filter((q) => q.id !== a.id)); addBtn.current?.focus(); };
  const take = (read: RingRead, name: string, of: 'shape' | 'line', said = '') => {
    if ('error' in read) return setNote({ text: `${read.error}.`, bad: true, of });
    const a = fresh(name, read.ring);
    setRows([...rows, a]);
    setFocus(a.id);
    setNote({ text: `Added "${a.name}". Set its kind and reason in the list.${said}`, of });
  };
  const addShape = () => {
    const q = now.shapes.find((x) => x.id === shape);
    if (!q) return setNote({ text: 'Choose a shape first.', bad: true, of: 'shape' });
    take(q.read, q.name, 'shape', q.holes ? ' The openings in the shape were left out, so they count as inside.' : '');
  };
  const addStretch = () => {
    if (!track) return;
    const bad = (text: string) => setNote({ text, bad: true, of: 'line' });
    const [x0, x1] = [stationOf(by.from, track, tag, 'from'), stationOf(by.to, track, tag, 'to')];
    if (x0 == null || x1 == null) return bad(`Enter stations from 0 to ${track.length.toFixed(2)}, as 1234.5 or 1+234.5, or names of structures of this line.`);
    if (x1 - x0 < 0.1) return bad('The end has to come after the start.');
    const [l, r] = [readNum(by.left, 0, WIDTH_MAX), readNum(by.right, 0, WIDTH_MAX)];
    if (l == null || r == null) return bad(`Enter a width of 0 to ${WIDTH_MAX} m for each side.`);
    take(stretchRing(track, now.spans, x0, x1, l, r), `${chainage(x0)} to ${chainage(x1)}`, 'line');
  };
  const zoom = (a: Area) => {
    if (changed && !confirm('Close without saving the restricted areas, and go to this one on the map?')) return;
    close();
    if (!runtime.map) return;
    showMap();
    runtime.nav?.interrupt();
    flyToBounds(runtime.map, ...ringBox(a.ring));
  };
  const said = (of: 'shape' | 'line') => <div role="status">{note?.of === of && <p className={`small${note.bad ? ' bad' : ''}`}>{note.text}</p>}</div>;
  const field = (k: 'from' | 'to' | 'left' | 'right', label: string) => (
    <label>{label} <input maxLength={40} autoComplete="off" list={k === 'from' || k === 'to' ? `${id}st` : undefined} inputMode={k === 'left' || k === 'right' ? 'decimal' : 'text'} value={by[k]} onChange={(e) => setBy({ ...by, [k]: e.target.value })} /></label>
  );

  return (
    <Modal label="Restricted areas" className="line-settings land-win" onClose={leave}>
      <div className="info-head"><b>Restricted areas</b><button className="x" onClick={leave} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <div className="ls-body" ref={box}>
        <p className="small">{KINDS.map((k, i) => <span key={k}>{i > 0 && ' '}<b>{AREA_LABEL[k]}:</b> {MEANS[k]}.</span>)} Spans may cross every area. Only the centre of a structure is tested, not its footing or its lot.</p>
        {rows.length > 0 ? (
          <div className="ls-scroll">
            <table>
              <thead><tr><th scope="col">Kind</th><th scope="col">Name</th><th scope="col">Reason</th><th scope="col" className="r">Corners</th><th aria-label="Zoom to" /><th aria-label="Remove" /></tr></thead>
              <tbody>
                {rows.map((a, i) => {
                  const name = a.name.trim() || `area ${i + 1}`;
                  const bad = tried > 0 && !a.name.trim();
                  return (
                    <tr key={a.id}>
                      <td><select aria-label={`Kind, ${name}`} value={a.kind} onChange={(e) => edit(a, { kind: e.target.value as AreaKind })}>{KINDS.map((k) => <option key={k} value={k}>{AREA_LABEL[k]}</option>)}</select></td>
                      <td>
                        <input className="wide" autoFocus={a.id === focus} maxLength={NAME_MAX} aria-label={`Name, area ${i + 1}`} aria-invalid={bad} aria-describedby={bad ? id + a.id : undefined} value={a.name} onChange={(e) => edit(a, { name: e.target.value })} />
                        {bad && <span id={id + a.id} className="bad"> Enter a name</span>}
                      </td>
                      <td><input className="wide land-why" maxLength={REASON_MAX} aria-label={`Reason, ${name}`} value={a.reason ?? ''} onChange={(e) => edit(a, { reason: e.target.value || undefined })} /></td>
                      <td className="r">{a.ring.length}</td>
                      <td><button className="proj-icon" onClick={() => zoom(a)} title="Zoom to it on the map" aria-label={`Zoom to ${name}`}><Icon name="locate" /></button></td>
                      <td><button className="proj-icon danger" onClick={() => remove(a)} title="Remove" aria-label={`Remove ${name}`}><Icon name="close" /></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="small">No areas yet. Add one below.</p>}
        {full && <p className="ls-warn small">{MAX_AREAS} areas at most.</p>}

        <h4>Add from a shape</h4>
        <div className="land-new">
          <p className="muted small">A drawn area, rectangle or circle, or a closed shape of an imported Google Earth file. The area is a copy: it stays when the shape is changed or removed.</p>
          <div className="ls-line">
            <select className="land-line" aria-label="Closed shape" value={shape} disabled={!now.shapes.length} onChange={(e) => { setShape(e.target.value); setNote(null); }}>
              <option value="">{now.shapes.length ? 'Choose a shape' : 'No closed shapes in this project'}</option>
              {drawings.map((d) => (
                <optgroup key={d} label={d}>
                  {now.shapes.filter((q) => q.drawing === d).map((q) => <option key={q.id} value={q.id} disabled={'error' in q.read}>{q.name}{'error' in q.read ? ` (${q.read.error})` : ''}</option>)}
                </optgroup>
              ))}
            </select>
            <button ref={addBtn} className="btn" onClick={addShape} disabled={full}>Add this shape</button>
            <button className="btn" onClick={() => { if (store()) drawArea(); }} disabled={full} title="Saves the list, then lets you click the corners on the map. The window comes back when the shape is closed">Save and draw on the map</button>
          </div>
          {said('shape')}
        </div>

        <h4>Add along a line</h4>
        {track ? (
          <div className="land-new">
            <p className="muted small">Left and right are seen going from {tag(track.route[0])} to {tag(track.route[track.route.length - 1])}. The area stays on the ground when the line is moved later.</p>
            <div className="ls-line land-add">
              <select className="land-line" aria-label="Line" value={by.line} onChange={(e) => setBy({ ...by, line: e.target.value, from: '', to: '' })}>{now.tracks.map((t) => <option key={t.first} value={t.first}>{now.names.get(t.first)}</option>)}</select>
              {field('from', 'From station')}{field('to', 'To station')}{field('left', 'Left (m)')}{field('right', 'Right (m)')}
              <button className="btn" onClick={addStretch} disabled={full}>Add this stretch</button>
            </div>
            <datalist id={`${id}st`}>{track.route.map((st, i) => <option key={i} value={chainage(track.x[i], 2)} label={tag(st)} />)}</datalist>
            {said('line')}
          </div>
        ) : <p className="small">There is no line yet.</p>}
      </div>
      <div className="info-actions imp-actions">
        {tried > 0 && wrong && <span className="bad small" role="alert">Every area needs a name</span>}
        <button className="primary" onClick={() => { if (store()) close(); }}>Save</button>
        <button onClick={leave}>Cancel</button>
      </div>
    </Modal>
  );
}
