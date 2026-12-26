import { useEffect, useMemo, useRef, useState } from 'react';
import { CrsId, CRS_BY_ID, CRS_LIST } from '../core/crs';
import {
  betterFrame, crossingsOf, distanceToLines, Drawn, DrawnFile, DrawnKind, extent, Frame, groundOf, KIND_NAME, layersWithLevel, MAX_DRAWING_MB, MAX_PINS, MAX_SHAPES, outsideSystem,
  pacer, placeAll, Placed, share, Stopped, toItem, Unit, UNITS,
} from '../core/drawingRead';
import { readDxf } from '../core/dxfRead';
import type { DrawingSettings, TakeAs } from '../core/importSettings';
import { itemsBounds } from '../core/kmlImport';
import type { Crossing } from '../core/lineDesign';
import { Part, readShapes, ShapeLayer, unzip } from '../core/shpRead';
import { newId, structureTag, useStore } from '../core/store';
import { GROUND_OFFSET_M, MAX_GROUND_PTS } from '../core/surveyGround';
import { newPoints, pointsNearLines } from '../core/surveyImport';
import type { Span, Structure } from '../core/types';
import { withBusy } from './busy';
import { flyToBounds } from './ImportDialog';
import { Icon } from './Icons';
import { ImportSettings } from './ImportSettings';
import { setLayout } from './layout';
import { Modal } from './Modal';
import './surveyImport.css';
import './drawingImport.css';

// Import of a DXF drawing or a shapefile: as a drawing on the map (kept like a Google Earth
// file), as surveyed ground levels, or as line crossings. The user says what the coordinates
// mean and sees where the drawing falls before anything reaches the project.

const KINDS: DrawnKind[] = ['point', 'text', 'line', 'area'];
const TAKE: { id: TakeAs; label: string }[] = [{ id: 'drawing', label: 'Drawing on the map' }, { id: 'ground', label: 'Survey ground points' }, { id: 'crossings', label: 'Line crossings' }];
const LL_NAME = 'WGS 84 latitude and longitude, in degrees';
const crsName = (c: Frame['crs']) => (c === 'll' ? LL_NAME : CRS_BY_ID[c].name);
const SHOWN = 200;
const FAR = 5000;

const num = (n: number) => n.toLocaleString('en');
const count = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const dist = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 100000 ? 1 : 0)} km`);
const read = (s: string) => (s.trim() ? Number(s) : NaN);

interface Loaded { name: string; data: DrawnFile; /** Of shapefiles only. */ shapes: ShapeLayer[] | null }
interface Done { title: string; lines: string[] }
interface Typed { kv?: string; z?: string; comm?: boolean }

async function load(files: File[], stopped: () => boolean): Promise<Loaded> {
  if (files.reduce((n, f) => n + f.size, 0) > MAX_DRAWING_MB * 1024 * 1024) throw new Error(`Files of more than ${MAX_DRAWING_MB} MB cannot be read. Save only the layers you need to a new file`);
  const pace = pacer(stopped);
  const parts: Part[] = [];
  let title = '';
  for (const f of files) {
    const data = new Uint8Array(await f.arrayBuffer());
    if (/\.dwg$/i.test(f.name)) throw new Error('DWG drawings cannot be read. Open it in AutoCAD or another CAD program and save it as an ASCII DXF');
    if (data[0] === 0x50 && data[1] === 0x4b) { parts.push(...await unzip(data)); title = f.name; } else parts.push({ name: f.name, data });
  }
  const dxf = parts.filter((p) => /\.dxf$/i.test(p.name));
  const shp = parts.filter((p) => /\.shp$/i.test(p.name));
  if (dxf.length > 1 || (dxf.length && shp.length)) throw new Error('Import one DXF at a time, and not together with a shapefile');
  const name = (title || (dxf[0] ?? shp[0])?.name || 'Drawing').replace(/^.*\//, '').replace(/\.[^.]*$/, '');
  const got = dxf.length ? await readDxf(dxf[0].data, pace) : await readShapes(parts, pace);
  if (!got.objects.length) throw new Error(`There is nothing in this file that can be imported${got.left.length ? `. Left out: ${got.left.slice(0, 8).map((l) => `${l.what} (${num(l.n)})`).join(', ')}` : ''}`);
  return { name, data: got, shapes: 'shapes' in got ? (got as { shapes: ShapeLayer[] }).shapes : null };
}

/** Whether the browser can keep this much more text. The drawings of a project are stored in it. */
function roomFor(chars: number): boolean {
  const key = 'phgrid.roomTest';
  try { localStorage.setItem(key, 'x'.repeat(chars)); return true; } catch { return false; } finally { try { localStorage.removeItem(key); } catch { /* storage blocked */ } }
}

export function DrawingImport() {
  const ground = useStore((s) => s.ground);
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const crossings = useStore((s) => s.crossings);
  const projectCrs = useStore((s) => s.crs);
  const input = useRef<HTMLInputElement>(null);
  /** The newest read; an older one that finishes later is ignored. */
  const turn = useRef(0);

  const [file, setFile] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<Done | null>(null);
  const [crs, setCrs] = useState<Frame['crs'] | ''>('');
  const [unit, setUnit] = useState<Unit | ''>('');
  const [swap, setSwap] = useState(false);
  const [as, setAs] = useState<TakeAs>('drawing');
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [kinds, setKinds] = useState<ReadonlySet<DrawnKind>>(new Set(KINDS));
  const [nameField, setNameField] = useState('');
  const [levelField, setLevelField] = useState('');
  const [mode, setMode] = useState<'add' | 'replace'>('add');
  const [placed, setPlaced] = useState<(Placed | null)[] | null>(null);
  const [typed, setTyped] = useState<Record<string, Typed>>({});
  const [allKv, setAllKv] = useState('');
  const [fileLevels, setFileLevels] = useState(false);
  const [leaveOut, setLeaveOut] = useState('');

  // ---------------------------------------------------------------- reading the file

  useEffect(() => () => { turn.current = -1; }, []); // closed while reading
  const own = projectCrs === 'auto' ? '' : projectCrs;

  const onFiles = async (list: File[]) => {
    if (!list.length) return;
    const mine = ++turn.current;
    setDone(null);
    setFile(null);
    setErr('');
    setBusy(true);
    await new Promise((r) => window.setTimeout(r, 30)); // let "Reading" show first
    try {
      const got = await load(list, () => turn.current !== mine);
      if (turn.current !== mine) return;
      const says = got.shapes?.filter((s) => s.prj || s.oddPrj) ?? [];
      const id = says[0]?.prj?.id;
      // a .prj that names another system must not be read in the project's one without a word
      setCrs(says.length ? (id && says.every((s) => s.prj?.id === id) ? id : '') : own);
      setUnit(got.data.unit ?? '');
      setSwap(false);
      setOff(new Set(got.data.layers.filter((l) => l.off).map((l) => l.name)));
      setKinds(new Set(KINDS));
      setNameField('');
      setLevelField('');
      setTyped({});
      setAllKv('');
      setFileLevels(false);
      setLeaveOut('');
      setFile(got);
    } catch (e) {
      if (turn.current === mine && !(e instanceof Stopped)) setErr(e instanceof RangeError ? 'This file is damaged and cannot be read' : e instanceof Error && e.message ? e.message : 'Could not read that file');
    }
    if (turn.current === mine) setBusy(false);
  };

  // ---------------------------------------------------------------- what is in it and where it falls

  const objects = useMemo<Drawn[]>(() => file?.data.objects ?? [], [file]);
  const layers = file?.data.layers ?? [];
  const frame = useMemo<Frame | null>(() => (crs && (crs === 'll' || unit) ? { crs, unit: unit || 'm', swap } : null), [crs, unit, swap]);
  useEffect(() => {
    setPlaced(null);
    if (!frame || !objects.length) return;
    let gone = false;
    placeAll(objects, frame, pacer(() => gone)).then((p) => { if (!gone) setPlaced(p); }, (e) => { if (!gone && !(e instanceof Stopped)) setErr('The places of the drawing could not be worked out'); });
    return () => { gone = true; };
  }, [objects, frame]);

  const table = useMemo(() => {
    const out = new Map(layers.map((l) => [l.name, { point: 0, text: 0, line: 0, area: 0 }]));
    for (const o of objects) out.get(o.layer)![o.kind]++;
    return out;
  }, [objects]); // eslint-disable-line react-hooks/exhaustive-deps
  const withLevel = useMemo(() => ({ point: layersWithLevel(objects, 'point'), line: layersWithLevel(objects, 'line') }), [objects]);
  const ticked = useMemo(() => objects.map((o) => !off.has(o.layer) && kinds.has(o.kind)), [objects, off, kinds]);
  const chosen = useMemo(() => objects.filter((_, i) => ticked[i]), [objects, ticked]);
  const at = useMemo(() => placed?.map((p, i) => (ticked[i] ? p : null)) ?? null, [placed, ticked]);
  const lost = useMemo(() => (placed ? placed.filter((p, i) => ticked[i] && !p).length : 0), [placed, ticked]);
  const box = useMemo(() => extent(chosen), [chosen]);
  const better = useMemo(() => (frame && chosen.length ? betterFrame(chosen, frame) : null), [frame, chosen]);
  const odd = useMemo(() => (at && frame ? outsideSystem(at, frame.crs) : 0), [at, frame]);
  const cross = useMemo(() => (at && frame ? crossingsOf(objects, at, () => true, frame, structures, spans, crossings) : null), [objects, at, frame, structures, spans, crossings]);
  const meets = !!cross && cross.list.length + cross.had > 0;
  const near = useMemo(() => (at && !meets ? distanceToLines(at, structures, spans) : null), [at, meets, structures, spans]);

  const shapeOf = useMemo(() => new Map(file?.shapes?.map((s) => [s.name, s]) ?? []), [file]);
  const fields = useMemo(() => {
    const all = file?.shapes?.flatMap((s) => s.table?.fields ?? []) ?? [];
    const names = (l: typeof all) => [...new Set(l.map((f) => f.name))];
    return { all: names(all), number: names(all.filter((f) => f.number)) };
  }, [file]);
  const fieldAt = (o: Drawn, name: string) => {
    const t = shapeOf.get(o.layer)?.table;
    return { t, i: name && t ? t.fields.findIndex((f) => f.name === name) : -1 };
  };
  const nameOf = (o: Drawn) => {
    const { t, i } = fieldAt(o, nameField);
    return o.text || (i >= 0 ? t!.text(o.rec!, i) : '') || (o.kind === 'line' || o.kind === 'area' ? o.layer : '');
  };

  /** What the .prj files of the ticked layers say. */
  const says = (file?.shapes ?? []).filter((s) => !off.has(s.name));
  const systems = new Set(says.map((s) => s.prj?.id ?? s.prj?.name ?? (s.oddPrj ? '?' : '')).filter(Boolean));
  const said = says.find((s) => s.prj)?.prj;

  // ---------------------------------------------------------------- what would be imported

  const gr = useMemo(() => {
    if (as !== 'ground' || !frame) return null;
    return groundOf(chosen, frame, levelField ? (o) => { const { t, i } = fieldAt(o, levelField); return i >= 0 ? t!.value(o.rec!, i) : ''; } : undefined);
  }, [as, frame, chosen, levelField, shapeOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const fresh = useMemo(() => (gr ? (mode === 'add' ? newPoints(gr.points, ground) : gr.points) : []), [gr, mode, ground]);
  const total = fresh.length + (mode === 'add' ? ground.length : 0);
  const badKey = useMemo(() => (gr ? `${levelField}|${gr.bad.map((b) => b.n).join()}` : ''), [gr, levelField]);

  const rows = as === 'crossings' && cross ? cross.list.slice(0, SHOWN).map((c) => {
    const t = typed[c.key] ?? {};
    const comm = !!t.comm;
    const kvText = t.kv ?? allKv;
    const zText = t.z ?? (fileLevels && c.z != null ? String(+c.z.toFixed(3)) : '');
    const kv = comm ? 0 : read(kvText);
    const z = read(zText);
    return {
      c, comm, kvText, zText, kv, z, ready: (comm || kvText.trim() !== '') && zText.trim() !== '',
      kvBad: !comm && kvText.trim() !== '' && !(kv > 0 && kv <= 1500), zBad: zText.trim() !== '' && !(z >= -100 && z <= 5000),
    };
  }) : [];
  const ready = rows.filter((r) => r.ready);
  const wrong = rows.filter((r) => r.kvBad || r.zBad);

  const inPlace = at ? at.filter(Boolean).length : 0;
  const pins = useMemo(() => objects.filter((o, i) => at?.[i] && (o.kind === 'point' || o.kind === 'text')).length, [objects, at]);
  const over = as === 'drawing'
    ? pins > MAX_PINS ? `${num(pins)} points and texts are ticked. Each one is a pin on the map, and at most ${num(MAX_PINS)} can be added at once. Untick layers or texts.`
      : inPlace > MAX_SHAPES ? `${num(inPlace)} objects are ticked. At most ${num(MAX_SHAPES)} can be added at once. Untick layers.` : ''
    : as === 'ground' && total > MAX_GROUND_PTS
      ? `${mode === 'add' && ground.length ? `With the ${num(ground.length)} already in the project, this makes ${count(total, 'point')}` : `These are ${count(total, 'point')}`}. A project holds at most ${num(MAX_GROUND_PTS)}, so nothing can be imported.` : '';
  const can = !!file && !!frame && !!at && !over && systems.size < 2
    && (as === 'drawing' ? inPlace > 0 : as === 'ground' ? !!gr && fresh.length > 0 && (!gr.bad.length || leaveOut === badKey) : ready.length > 0 && !wrong.length);

  // ---------------------------------------------------------------- actions

  const close = () => setLayout({ dialog: null });
  const leave = () => { if (!(file || busy) || done || confirm('Close without importing?')) close(); };
  const finish = (d: Done) => { setDone(d); setFile(null); };
  const tick = <T,>(set: ReadonlySet<T>, v: T, on: boolean) => { const next = new Set(set); if (on) next.add(v); else next.delete(v); return next; };
  const type = (key: string, p: Typed) => setTyped({ ...typed, [key]: { ...typed[key], ...p } });

  const applySettings = (s: DrawingSettings): string[] => {
    if (s.crs) setCrs(s.crs);
    if (s.unit) setUnit(s.unit);
    setSwap(s.swap);
    setAs(s.as);
    return [];
  };

  const runImport = async () => {
    if (!can || !file || !frame || !at) return;
    setErr('');
    const s = useStore.getState();
    const out = lost ? [`${count(lost, 'object')} outside the Philippines left out.`] : [];
    if (as === 'drawing') {
      const got = await withBusy('Adding the drawing', () => {
        const items = objects.flatMap((o, i) => (at[i] ? [toItem(o, at[i]!, nameOf(o), layers.length > 1 ? o.layer : '')] : []));
        // ids are added to every shape when it is stored
        return { items, fits: roomFor(JSON.stringify(items).length + items.length * 40 + 1000) };
      }, inPlace > 2000);
      if (turn.current === -1) return; // closed meanwhile
      if (!got.fits) { setErr('This drawing is too large for the storage of this browser, so nothing was added. Tick fewer layers, or remove drawings you no longer need.'); return; }
      const bounds = itemsBounds(got.items)!;
      s.addOverlay({ name: file.name, visible: true, items: got.items, bounds });
      finish({ title: `${count(got.items.length, 'object')} added to the map`, lines: [...out, `They are in the Project Explorer under Drawings, as "${file.name}".`] });
      flyToBounds(bounds);
    } else if (as === 'ground' && gr) {
      const next = mode === 'add' ? [...s.ground, ...fresh] : fresh;
      s.setGround(next);
      const by = pointsNearLines(next, s.structures, s.spans);
      const same = gr.points.length - fresh.length;
      finish({
        title: `${count(fresh.length, 'ground point')} imported`,
        lines: [
          ...(same ? [`${count(same, 'point')} already in the project ${same === 1 ? 'was' : 'were'} not added again.`] : []),
          ...(gr.flat ? [`${count(gr.flat, 'point')} without a level left out.`] : []),
          ...(gr.bad.length ? [`${count(gr.bad.length, 'point')} left out because ${gr.bad.length === 1 ? 'it' : 'they'} could not be used.`] : []),
          `Of the ${count(next.length, 'point')} now in the project:`,
          `${count(by.near, 'point')} within ${GROUND_OFFSET_M} m of a line ${by.near === 1 ? 'is' : 'are'} used as ground under it.`,
          ...(by.atEnd ? [`${count(by.atEnd, 'point')} at a structure ${by.atEnd === 1 ? 'is' : 'are'} not used: the structure's own elevation counts there.`] : []),
          ...(by.off ? [`${count(by.off, 'point')} ${by.off === 1 ? 'is' : 'are'} farther than ${GROUND_OFFSET_M} m from every line, so ${by.off === 1 ? 'it is' : 'they are'} not used.`] : []),
        ],
      });
    } else if (as === 'crossings') {
      const next: Record<string, Crossing> = { ...s.crossings };
      for (const r of ready) {
        const id = newId('x');
        const note = nameOf(objects[r.c.at]).trim().slice(0, 60);
        next[id] = { id, lng: r.c.lng, lat: r.c.lat, z: r.z, kv: r.kv, ...(r.comm && { comm: true as const }), ...(note && { note }) };
      }
      useStore.setState({ crossings: next }); // all at once: one undo step
      const rest = cross!.list.length - ready.length;
      finish({ title: `${count(ready.length, 'line crossing')} added`, lines: rest ? [`${count(rest, 'place')} without a voltage or a level left out.`] : [] });
    }
  };

  // ---------------------------------------------------------------- the window

  const where = !at ? '' : !inPlace ? 'Outside the Philippines'
    : meets ? 'It crosses the lines of this project'
      : near ? `The nearest point is about ${dist(near.m)} from the nearest ${near.to} of this project` : 'In the Philippines. This project has no structures to compare with';
  const shapes = file?.shapes;

  return (
    <Modal label="Import a DXF or shapefile" className="survey-import drawing-import" onClose={leave}>
      <div className="info-head"><b>Import a DXF or shapefile</b><button className="x" onClick={leave} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <input ref={input} type="file" multiple accept=".dxf,.dwg,.shp,.dbf,.shx,.prj,.cpg,.zip" hidden onChange={(e) => { void onFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />

      <div className="svi-body">
        {done && (
          <div role="status">
            <p className="svi-title">{done.title}</p>
            {done.lines.map((l, i) => <p key={i} className="small">{l}</p>)}
            <p className="small muted">Undo takes the import back.</p>
          </div>
        )}
        {!file && !done && (
          <>
            <p className="small">You say what the coordinates mean and see where the drawing falls before anything is added.</p>
            <ul className="small">
              <li><b>DXF:</b> only as ASCII. Binary DXF and DWG are not read: in AutoCAD use Save As, choose DXF, and under Tools, Options, DXF Options choose ASCII.</li>
              <li><b>Shapefile:</b> choose the .shp together with its .dbf, .prj and .cpg, or one .zip with all of them.</li>
              <li>Up to {MAX_DRAWING_MB} MB.</li>
            </ul>
          </>
        )}
        {busy && <p className="small imp-busy" role="status">Reading the file…</p>}
        {err && <p className="small bad" role="alert">{err}</p>}

        {file && (
          <>
            <ImportSettings what="drawing" now={() => ({ for: 'drawing', crs, unit: crs === 'll' ? '' : unit, swap, as })} use={applySettings} />
            <div className="imp-grid">
              <span className="muted">File</span>
              <span className="svi-file">{file.name}</span>
              <label htmlFor="dri-crs" className="muted">System</label>
              <select id="dri-crs" value={crs} aria-invalid={!crs} onChange={(e) => setCrs(e.target.value as Frame['crs'] | '')}>
                {!crs && <option value="">Choose the coordinate system</option>}
                <option value="ll">{LL_NAME}</option>
                {CRS_LIST.filter((c) => c.id !== 'auto').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              {crs !== 'll' && (
                <>
                  <label htmlFor="dri-unit" className="muted">Unit</label>
                  <select id="dri-unit" value={unit} aria-invalid={!unit} onChange={(e) => setUnit(e.target.value as Unit | '')}>
                    {!unit && <option value="">Choose the unit of the drawing</option>}
                    {UNITS.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
                  </select>
                </>
              )}
              <span className="muted">Take as</span>
              <div className="seg" role="group" aria-label="Take as">
                {TAKE.map((t) => <button key={t.id} type="button" className={as === t.id ? 'on' : ''} aria-pressed={as === t.id} onClick={() => setAs(t.id)}>{t.label}</button>)}
              </div>
              {shapes && as !== 'ground' && fields.all.length > 0 && (
                <>
                  <label htmlFor="dri-name" className="muted">Names from</label>
                  <select id="dri-name" value={nameField} onChange={(e) => setNameField(e.target.value)}>
                    <option value="">No field</option>
                    {fields.all.map((f) => <option key={f} value={f}>{f}</option>)}
                  </select>
                </>
              )}
              {shapes && as === 'ground' && fields.number.length > 0 && (
                <>
                  <label htmlFor="dri-level" className="muted">Levels from</label>
                  <select id="dri-level" value={levelField} onChange={(e) => setLevelField(e.target.value)}>
                    <option value="">The points themselves</option>
                    {fields.number.map((f) => <option key={f} value={f}>Field {f}, in metres</option>)}
                  </select>
                </>
              )}
            </div>
            <label className="imp-check">
              <input type="checkbox" checked={swap} onChange={(e) => setSwap(e.target.checked)} />
              <span>{crs === 'll' ? 'Swap the axes: x is the latitude and y the longitude' : 'Swap the axes: x is the northing and y the easting'}</span>
            </label>
            {!shapes && <p className="small muted">A DXF does not say its coordinate system. {file.data.unit ? `It gives its unit as ${UNITS.find((u) => u.id === file.data.unit)!.label.toLowerCase()}, which is often not what it was drawn in.` : 'It does not give its unit either.'}</p>}
            {shapes && systems.size > 1 && <p className="small bad">The ticked layers are in different coordinate systems by their .prj files. Tick only the ones in the same system.</p>}
            {shapes && systems.size === 1 && (said?.id
              ? <p className={`small ${crs && crs !== said.id ? 'svi-warn' : 'muted'}`}>The .prj file says {crsName(said.id)}.{crs && crs !== said.id ? ' You chose another system.' : ''}</p>
              : <p className="small svi-warn">{said ? `The .prj file names "${said.name}", which is not one of the systems here.` : 'The .prj file cannot be read.'} Choose the system yourself, or save the shapefile in one of these systems first.</p>)}
            {shapes && !systems.size && <p className="small svi-warn">There is no .prj file, so the coordinate system is not known. Check the one above.</p>}

            <h4>Layers</h4>
            <div className="svi-links small">
              <button type="button" className="link" onClick={() => setOff(new Set())}>All</button>
              <button type="button" className="link" onClick={() => setOff(new Set(layers.map((l) => l.name)))}>None</button>
              {KINDS.filter((k) => objects.some((o) => o.kind === k)).map((k) => (
                <label key={k} className="dri-kind"><input type="checkbox" checked={kinds.has(k)} onChange={(e) => setKinds(tick(kinds, k, e.target.checked))} /> {KIND_NAME[k][1][0].toUpperCase() + KIND_NAME[k][1].slice(1)}</label>
              ))}
            </div>
            <div className="svi-scroll" tabIndex={0} role="region" aria-label="Layers of the drawing">
              <table>
                <thead><tr><th>Layer</th>{KINDS.map((k) => <th key={k} className="dri-r">{KIND_NAME[k][1][0].toUpperCase() + KIND_NAME[k][1].slice(1)}</th>)}<th>Levels</th></tr></thead>
                <tbody>
                  {layers.map((l) => (
                    <tr key={l.name}>
                      <td className="dri-layer">
                        <label><input type="checkbox" checked={!off.has(l.name)} onChange={(e) => setOff(tick(off, l.name, !e.target.checked))} /><i style={{ background: l.color }} aria-hidden="true" />{l.name}{l.off && <span className="muted"> (off in the file)</span>}</label>
                      </td>
                      {KINDS.map((k) => <td key={k} className="r">{table.get(l.name)?.[k] ? num(table.get(l.name)![k]) : ''}</td>)}
                      <td>{withLevel.point.has(l.name) || withLevel.line.has(l.name) ? 'Yes' : 'None'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small muted">A layer whose points and lines are all at level 0 is taken as having no levels.</p>
            {file.data.left.length > 0 && <p className="small svi-warn">Not read: {file.data.left.slice(0, 20).map((l) => `${l.what} (${num(l.n)})`).join(', ')}{file.data.left.length > 20 ? ` and ${file.data.left.length - 20} other kinds` : ''}.</p>}
            {file.data.notes.map((n, i) => <p key={i} className="small svi-warn">{n}</p>)}

            <h4>Where it falls</h4>
            {box && <p className="small">In the file: x {box[0].toFixed(crs === 'll' ? 6 : 2)} to {box[2].toFixed(crs === 'll' ? 6 : 2)}, y {box[1].toFixed(crs === 'll' ? 6 : 2)} to {box[3].toFixed(crs === 'll' ? 6 : 2)}.</p>}
            <div aria-live="polite">
              {!chosen.length && <p className="small bad">Nothing is ticked.</p>}
              {!crs && <p className="small bad">Choose the coordinate system of the file.</p>}
              {crs && crs !== 'll' && !unit && <p className="small bad">Choose the unit of the drawing.</p>}
              {frame && !at && <p className="small muted">Working out the places…</p>}
              {where && chosen.length > 0 && <p className={`small ${!inPlace ? 'bad' : near && near.m > FAR ? 'svi-warn' : ''}`}>{where}.{inPlace && near && near.m > FAR ? ' Check the coordinate system.' : ''}</p>}
              {better && frame && share(chosen, better) > 0 && (
                <p className="small svi-warn svi-links">
                  <span>{better.swap !== frame.swap ? 'With the axes swapped' : `Read in ${UNITS.find((u) => u.id === better.unit)!.label.toLowerCase()}`} it would fall in the Philippines.</span>
                  <button type="button" className="link" onClick={() => { setSwap(better.swap); setUnit(better.unit); }}>Use that</button>
                </p>
              )}
              {inPlace > 0 && lost > 0 && <p className="small svi-warn">{count(lost, 'object')} {lost === 1 ? 'is' : 'are'} not wholly in the Philippines and will be left out.</p>}
              {odd > 0 && crs && crs !== 'll' && <p className="small svi-warn">{count(odd, 'object')} outside the area {CRS_BY_ID[crs as CrsId].name} is meant for. Check the coordinate system.</p>}
            </div>
            {at && inPlace > 0 && <Picture objects={objects} at={at} structures={structures} spans={spans} />}

            {as === 'drawing' && (
              <>
                <h4>Check</h4>
                <p className="small">{count(inPlace, 'object')} will be drawn on the map, like an imported Google Earth file. Nothing is turned into structures or spans. A drawing on the map is flat: it does not keep the levels.</p>
              </>
            )}
            {as === 'ground' && gr && (
              <>
                {ground.length > 0 && (
                  <>
                    <h4>Points in the project ({num(ground.length)})</h4>
                    <div className="imp-grid svi-one">
                      <div className="seg" role="group" aria-label="Points in the project">
                        {([['add', 'Keep and add'], ['replace', 'Replace all']] as const).map(([id, label]) => <button key={id} type="button" className={mode === id ? 'on' : ''} aria-pressed={mode === id} onClick={() => setMode(id)}>{label}</button>)}
                      </div>
                    </div>
                  </>
                )}
                <h4>Check</h4>
                <p className="small">{fresh.length || !gr.points.length ? <>{count(fresh.length, 'ground point')} can be imported.</> : 'Every ground point of this file is already in the project, so there is nothing to import.'} Only points count, not the corners of lines or the places of texts.</p>
                {gr.flat > 0 && <p className="small svi-warn">{count(gr.flat, 'point')} in layers without levels will be left out.</p>}
                {gr.zero > 0 && <p className="small svi-warn">{count(gr.zero, 'point')} {gr.zero === 1 ? 'is' : 'are'} at level 0 while others in the layer are not. Check that 0 is a real level there.</p>}
                {gr.points.length > fresh.length && <p className="small">{count(gr.points.length - fresh.length, 'point')} already in the project will not be added again.</p>}
                {gr.bad.length > 0 && (
                  <div className="svi-bad">
                    <p className="small bad">{count(gr.bad.length, 'point')} cannot be used{gr.bad.length > 5 ? '. The first 5' : ''}:</p>
                    <ul className="small">{gr.bad.slice(0, 5).map((b) => <li key={b.n}>Point {num(b.n)}: {b.why}</li>)}</ul>
                    {gr.points.length > 0 && (
                      <label className="imp-check">
                        <input type="checkbox" checked={leaveOut === badKey} onChange={(e) => setLeaveOut(e.target.checked ? badKey : '')} />
                        <span>Import without {gr.bad.length === 1 ? 'this point' : `these ${num(gr.bad.length)} points`}</span>
                      </label>
                    )}
                  </div>
                )}
              </>
            )}
            {as === 'crossings' && cross && (
              <>
                <h4>Places where a drawn line crosses the project</h4>
                {cross.had > 0 && <p className="small">{count(cross.had, 'place')} already {cross.had === 1 ? 'has' : 'have'} a line crossing and {cross.had === 1 ? 'is' : 'are'} not listed.</p>}
                {!cross.list.length ? <p className="small bad">No ticked line crosses a line of this project{cross.had ? ' at another place' : ''}.</p> : (
                  <>
                    <p className="small">Enter the voltage and the elevation above sea level of the wire nearest to yours. Places without both are left out.</p>
                    <div className="svi-links small dri-all">
                      <label>Voltage of all the lines (kV) <input inputMode="decimal" value={allKv} onChange={(e) => setAllKv(e.target.value)} /></label>
                      {cross.list.some((c) => c.z != null) && (
                        <label><input type="checkbox" checked={fileLevels} onChange={(e) => setFileLevels(e.target.checked)} /> Use the levels in the file: I confirm they are the elevation of the wire</label>
                      )}
                    </div>
                    <div className="svi-scroll" tabIndex={0} role="region" aria-label="Line crossings">
                      <table className="dri-cross">
                        <thead><tr><th>Line</th><th>Span</th><th>Communication</th><th>Voltage (kV)</th><th>Elevation (m)</th></tr></thead>
                        <tbody>
                          {rows.map((r, i) => {
                            const sp = spans[r.c.span];
                            const name = nameOf(objects[r.c.at]);
                            return (
                              <tr key={r.c.key}>
                                <th scope="row">{name}</th>
                                <td>{sp ? `${structureTag(structures[sp.a])} to ${structureTag(structures[sp.b])}` : ''}</td>
                                <td><input type="checkbox" checked={r.comm} aria-label={`Row ${i + 1}: communication line`} onChange={(e) => type(r.c.key, { comm: e.target.checked })} /></td>
                                <td><input inputMode="decimal" disabled={r.comm} value={r.comm ? '' : r.kvText} aria-label={`Row ${i + 1}: voltage in kV`} aria-invalid={r.kvBad} onChange={(e) => type(r.c.key, { kv: e.target.value })} /></td>
                                <td>
                                  <input inputMode="decimal" value={r.zText} aria-label={`Row ${i + 1}: elevation of the wire in metres`} aria-invalid={r.zBad} onChange={(e) => type(r.c.key, { z: e.target.value })} />
                                  {r.c.z != null && <span className="muted"> {r.c.z.toFixed(2)} in the file</span>}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    {cross.list.length > SHOWN && <p className="small svi-warn">The first {SHOWN} of {num(cross.list.length)} are listed, and only those can be added. Untick layers to see the others.</p>}
                    {wrong.length > 0 && <p className="small bad">{count(wrong.length, 'row')} with a value that cannot be used: enter a voltage up to 1500 kV and an elevation from -100 to 5000 m.</p>}
                    <p className="small" role="status">{num(ready.filter((r) => !wrong.includes(r)).length)} of {num(cross.list.length)} will be added.</p>
                  </>
                )}
              </>
            )}
            {over && <p className="small bad">{over}</p>}
          </>
        )}
      </div>

      <div className="info-actions imp-actions">
        <button type="button" className={file || done ? '' : 'primary'} onClick={() => input.current?.click()} disabled={busy}>{file || done ? 'Choose another file' : 'Choose files'}</button>
        {file && <button type="button" className="primary" onClick={() => void runImport()} disabled={!can}>Import</button>}
        <button type="button" className={done ? 'primary' : ''} onClick={done ? close : leave}>{done ? 'Close' : 'Cancel'}</button>
      </div>
    </Modal>
  );
}

const W = 720;
const H = 280;
const PAD = 14;
/** The drawing in its own colours with the project's lines over it, north up. */
function Picture({ objects, at, structures, spans }: { objects: Drawn[]; at: (Placed | null)[]; structures: Record<string, Structure>; spans: Record<string, Span> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [seen, setSeen] = useState(true);
  useEffect(() => {
    const g = canvas.current?.getContext('2d');
    if (!g) return;
    const box = () => ({ w: Infinity, s: Infinity, e: -Infinity, n: -Infinity });
    const grow = (b: ReturnType<typeof box>, x: number, y: number) => { b.w = Math.min(b.w, x); b.s = Math.min(b.s, y); b.e = Math.max(b.e, x); b.n = Math.max(b.n, y); };
    const drawing = box();
    for (const p of at) for (const r of p ?? []) for (const [x, y] of r) grow(drawing, x, y);
    const legs = Object.values(spans).filter((s) => structures[s.a] && structures[s.b]).map((s) => [structures[s.a], structures[s.b]]);
    const both = { ...drawing };
    for (const l of legs) for (const q of l) grow(both, q.lng, q.lat);
    const size = (b: ReturnType<typeof box>) => Math.max(b.e - b.w, b.n - b.s, 1e-4);
    // lines far away would leave the drawing as a dot
    const fits = size(both) <= size(drawing) * 8;
    const b = fits ? both : drawing;
    setSeen(!legs.length || fits);
    const kx = Math.cos((((b.s + b.n) / 2) * Math.PI) / 180);
    const k = Math.min((W - 2 * PAD) / Math.max((b.e - b.w) * kx, 1e-6), (H - 2 * PAD) / Math.max(b.n - b.s, 1e-6));
    const X = (lng: number) => W / 2 + (lng - (b.w + b.e) / 2) * kx * k;
    const Y = (lat: number) => H / 2 - (lat - (b.s + b.n) / 2) * k;
    g.clearRect(0, 0, W, H);
    g.lineWidth = 1;
    at.forEach((p, i) => {
      if (!p) return;
      const o = objects[i];
      g.strokeStyle = g.fillStyle = o.color;
      if (o.kind === 'point' || o.kind === 'text') { g.fillRect(X(p[0][0][0]) - 1.5, Y(p[0][0][1]) - 1.5, 3, 3); return; }
      g.beginPath();
      for (const r of p) r.forEach(([x, y], n) => (n ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y))));
      g.stroke();
    });
    g.lineWidth = 3;
    g.setLineDash([9, 5]);
    g.strokeStyle = '#ffb300';
    for (const [p, q] of legs) { g.beginPath(); g.moveTo(X(p.lng), Y(p.lat)); g.lineTo(X(q.lng), Y(q.lat)); g.stroke(); }
    g.setLineDash([]);
  }, [objects, at, structures, spans]);
  return (
    <figure className="dri-pic">
      <canvas ref={canvas} width={W} height={H} role="img" aria-label="The drawing and the lines of the project, north up" />
      <figcaption className="small muted">North is up. {seen ? 'Thick dashed lines are the lines of this project.' : 'The lines of this project reach much further than this drawing, so they are not in the picture.'}</figcaption>
    </figure>
  );
}
