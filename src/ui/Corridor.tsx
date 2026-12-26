import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { VOLTAGES } from '../catalog/voltages';
import { CRS_BY_ID } from '../core/crs';
import { newId, structureTag, useStore } from '../core/store';
import { lineIndex } from '../network/checks';
import { corridorOn, edgeCsv, piecesOf, shapeOf, Track } from '../network/corridor';
import { chainage } from '../network/profile';
import { draftRows, MAX_PARTS, partsOf, readDraft, stationText, StretchDraft, StretchField, WIDTH_MAX } from './corridorDraft';
import { Icon } from './Icons';
import { setLayout } from './layout';
import { Modal } from './Modal';
import './lineSettings.css';
import './land.css';

// Widths of the corridor to the left and right of a line, by stretch. Nothing is changed until Save.

const areaText = (m2: number) => `${m2.toLocaleString('en-US', { maximumFractionDigits: 0 })} m² (${(m2 / 10000).toFixed(3)} ha)`;
const FIELDS: { key: StretchField; label: string }[] = [
  { key: 'from', label: 'From station' }, { key: 'to', label: 'To station' }, { key: 'left', label: 'Left (m)' }, { key: 'right', label: 'Right (m)' },
];

export function Corridor() {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const addBtn = useRef<HTMLButtonElement>(null);
  // as it was when the window opened
  const [now] = useState(() => {
    const s = useStore.getState();
    const parts = s.design.corridor ?? [];
    const on = corridorOn(s.structures, s.spans, parts);
    const { lines, ofSpan } = lineIndex({ structures: s.structures, spans: s.spans, meta: s.explorer.lines });
    const picked = s.selected?.kind === 'span' ? ofSpan.get(s.selected.id)?.first : s.selected && on.tracks.find((t) => t.route.includes(s.selected!.id))?.first;
    return { projectId: s.projectId, structures: s.structures, spans: s.spans, parts, on, names: new Map(lines.map((l) => [l.first, l.name])), start: picked ?? on.tracks.find((t) => on.on.has(t.first))?.first ?? on.tracks[0]?.first ?? '' };
  });
  const [first] = useState(() => draftRows(now.on, now.parts, now.structures));
  const [rows, setRows] = useState(first);
  const [lost, setLost] = useState(() => now.parts.filter((p) => now.on.lost.includes(p.id)));
  const [line, setLine] = useState(now.start);
  const [ends, setEnds] = useState<[number, number]>([0, 1]);
  const [tried, setTried] = useState(0);
  const [focus, setFocus] = useState('');

  const tag = (st: string) => structureTag(now.structures[st]);
  const reads = useMemo(() => new Map(now.on.tracks.map((t) => [t.first, readDraft(rows.filter((r) => r.line === t.first), t, tag)])), [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = now.on.tracks.find((q) => q.first === line);
  const read = reads.get(line);
  const mine = rows.filter((r) => r.line === line);
  const wrongLine = (q: Track) => { const r = reads.get(q.first)!; return Object.keys(r.errors).length > 0 || !!r.overlap; };
  const wrong = now.on.tracks.some(wrongLine);
  const ready = !!t && !!read && !wrongLine(t);
  const shape = useMemo(() => (ready ? shapeOf(piecesOf(t, now.spans, read.list)) : null), [ready, t, read]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = lost.length !== now.on.lost.length || JSON.stringify(rows) !== JSON.stringify(first);
  const usual = t ? [...new Set(t.spans.map((s) => now.spans[s].voltage))] : [];
  const total = rows.length + lost.length;

  useEffect(() => { if (tried) box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [tried]);

  const close = () => setLayout({ dialog: null });
  const leave = () => { if (!changed || confirm('Close without saving the corridor widths?')) close(); };
  const save = () => {
    if (wrong) {
      if (!t || !wrongLine(t)) setLine(now.on.tracks.find(wrongLine)!.first);
      return setTried((n) => n + 1);
    }
    const s = useStore.getState();
    // another project was opened behind the window: these are not its values
    if (s.projectId !== now.projectId) { alert('Another project was opened in the meantime, so nothing was saved.'); return close(); }
    if (changed) {
      const corridor = [...now.on.tracks.flatMap((q) => partsOf(rows, reads.get(q.first)!.list, q, now.structures)), ...lost];
      const { corridor: _was, ...rest } = s.design;
      s.setDesign(corridor.length ? { ...rest, corridor } : rest);
    }
    close();
  };

  const choose = (first: string) => { setLine(first); setEnds([0, 1]); };
  const add = () => {
    if (!t) return;
    const w = String(VOLTAGES[now.spans[t.spans[Math.min(ends[0], t.spans.length - 1)]].voltage].rowHalfWidthM);
    const r: StretchDraft = { id: newId('k'), line, from: stationText(t.x[ends[0]]), to: stationText(t.x[ends[1]]), left: w, right: w, note: '' };
    setFocus(r.id);
    setRows([...rows, r]);
  };
  const edit = (r: StretchDraft, p: Partial<StretchDraft>) => setRows(rows.map((q) => (q.id === r.id ? { ...q, ...p } : q)));
  const remove = (r: StretchDraft) => {
    setRows(rows.filter((q) => q.id !== r.id));
    // the button pressed goes away with the row
    addBtn.current?.focus();
  };
  const exportCsv = () => {
    if (!t || !shape) return;
    const project = useStore.getState().projects.find((p) => p.id === now.projectId)?.name ?? 'Project';
    const name = now.names.get(line) ?? '';
    // the mark at the start tells Excel the file is UTF-8
    const url = URL.createObjectURL(new Blob(['\ufeff', edgeCsv(t, shape, tag, { crs: CRS_BY_ID[t.crs].name, line: name })], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${`${project} - Corridor edges ${name}`.replace(/[\\/:*?"<>|]+/g, ' ').trim()}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  return (
    <Modal label="Corridor widths" className="line-settings land-win" onClose={leave}>
      <div className="info-head"><b>Corridor widths</b><button className="x" onClick={leave} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <div className="ls-body" ref={box}>
        {!t ? <p className="small">There is no line yet. Build one first.</p> : (
          <>
            <div className="ls-line">
              <label htmlFor={`${id}line`}>Line</label>
              <select id={`${id}line`} className="land-line" value={line} onChange={(e) => choose(e.target.value)}>
                {now.on.tracks.map((q) => {
                  const n = rows.filter((r) => r.line === q.first).length;
                  return <option key={q.first} value={q.first}>{now.names.get(q.first)}{n ? `, ${n} stretch${n > 1 ? 'es' : ''}` : ''}{tried && wrongLine(q) ? ', to correct' : ''}</option>;
                })}
              </select>
            </div>
            <p className="small">
              Left and right are seen going from <b>{tag(t.route[0])}</b> to <b>{tag(t.route[t.route.length - 1])}</b>, as the profile runs. Widths are measured from the centerline.
              {' '}Without a stretch the usual width applies on both sides: {usual.map((v) => `${VOLTAGES[v].rowHalfWidthM} m (${VOLTAGES[v].label})`).join(', ')}.
            </p>
            <p className="ls-warn small">The right-of-way check does not use these widths. They change the corridor that is drawn and exported, its area and its coordinates.</p>
            {mine.length > 0 ? (
              <div className="ls-scroll">
                <table>
                  <thead><tr>{FIELDS.map((f) => <th key={f.key} scope="col">{f.label}</th>)}<th scope="col">Note</th><th scope="col" className="r">Area</th><th aria-label="Remove" /></tr></thead>
                  <tbody>
                    {mine.map((r, i) => {
                      const e = tried ? read!.errors[r.id] : undefined;
                      const over = tried > 0 && !!read!.overlap?.includes(r.id);
                      const msgs = [...FIELDS.flatMap((f) => (e?.[f.key] ? [`${f.label}: ${e[f.key]}`] : [])), ...(over ? ['This stretch lies partly over another one. Change its stations'] : [])];
                      return [
                        <tr key={r.id}>
                          {FIELDS.map((f, k) => (
                            <td key={f.key}>
                              <input
                                autoFocus={k === 0 && r.id === focus} className={k < 2 ? 'land-at' : undefined} maxLength={40} autoComplete="off" list={k < 2 ? `${id}st` : undefined}
                                inputMode={k < 2 ? 'text' : 'decimal'} aria-label={`${f.label}, stretch ${i + 1}`} aria-invalid={!!e?.[f.key] || (over && k < 2)} aria-describedby={msgs.length ? id + r.id : undefined}
                                value={r[f.key]} onChange={(ev) => edit(r, { [f.key]: ev.target.value })}
                              />
                            </td>
                          ))}
                          <td><input className="wide" maxLength={120} aria-label={`Note, stretch ${i + 1}`} value={r.note} onChange={(ev) => edit(r, { note: ev.target.value })} /></td>
                          <td className="r">{shape ? areaText(shape.by.get(r.id) ?? 0) : 'Not worked out'}</td>
                          <td><button className="proj-icon danger" onClick={() => remove(r)} title="Remove" aria-label={`Remove stretch ${i + 1}`}><Icon name="close" /></button></td>
                        </tr>,
                        msgs.length > 0 && <tr key={`${r.id}e`}><td colSpan={7} id={id + r.id} className="ls-err bad">{msgs.join(' · ')}</td></tr>,
                      ];
                    })}
                  </tbody>
                </table>
                <datalist id={`${id}st`}>{t.route.map((st, i) => <option key={i} value={stationText(t.x[i])} label={tag(st)} />)}</datalist>
              </div>
            ) : <p className="small">No stretches on this line. The usual width applies all along.</p>}
            <p className="muted small">Type a station in metres or as 1+234.5, up to {chainage(t.length, 2)}, or the name of a structure. Widths from 0 to {WIDTH_MAX} m.</p>
            <div className="ls-line land-add">
              {(['From structure', 'to'] as const).map((label, k) => (
                <label key={label}>{label}{' '}
                  <select value={ends[k]} onChange={(e) => { const v = +e.target.value; setEnds(k ? [ends[0], v] : [v, Math.max(v + 1, ends[1])]); }}>
                    {t.route.map((st, i) => ((k ? i > ends[0] : i < t.route.length - 1) ? <option key={i} value={i}>{tag(st)} ({chainage(t.x[i])})</option> : null))}
                  </select>
                </label>
              ))}
              <button ref={addBtn} className="btn" onClick={add} disabled={total >= MAX_PARTS} title={total >= MAX_PARTS ? `${MAX_PARTS} stretches at most` : undefined}>Add a stretch</button>
            </div>
            <h4>Area of the corridor</h4>
            <div role="status">
              {shape ? (
                <p className="small">
                  <b>{areaText(shape.area)}</b> for the whole line of {t.length.toFixed(2)} m{mine.length > 0 && <>, of which {areaText(shape.by.get('') ?? 0)} at the usual width</>}.
                  {' '}Measured in plan in {CRS_BY_ID[t.crs].name}. Ground that is covered twice at a bend counts once.
                </p>
              ) : <p className="small">The area shows here once every stretch is complete and none lies over another.</p>}
            </div>
            <div className="info-actions">
              <button onClick={exportCsv} disabled={!shape} title={shape ? 'Station, easting and northing of the left and right edge, with the widths shown here' : 'Correct the stretches first'}>Export the edge coordinates (.csv)</button>
            </div>
          </>
        )}
        {lost.length > 0 && (
          <>
            <h4>Not on a line any more</h4>
            <p className="small">The line has moved away from these stretches or was split there, so they are not drawn.</p>
            <ul className="land-lost">
              {lost.map((p, i) => (
                <li key={p.id}>
                  <span>Left {p.left} m, right {p.right} m{p.note ? `, ${p.note}` : ''}</span>
                  <button className="btn" aria-label={`Remove lost stretch ${i + 1}`} onClick={() => { setLost(lost.filter((q) => q !== p)); addBtn.current?.focus(); }}>Remove</button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <div className="info-actions imp-actions">
        {tried > 0 && wrong && <span className="bad small" role="alert">Correct the marked values to save</span>}
        <button className="primary" onClick={save}>Save</button>
        <button onClick={leave}>Cancel</button>
      </div>
    </Modal>
  );
}
