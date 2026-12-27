import { useEffect, useMemo, useRef, useState } from 'react';
import { defSupports, STRUCTURE_DEFS } from '../catalog/structures';
import { VoltageId, VOLTAGES } from '../catalog/voltages';
import { CrsId, CRS_BY_ID, CRS_LIST } from '../core/crs';
import { distanceM } from '../core/geo';
import { MAX_NAME, useStore } from '../core/store';
import { GROUND_OFFSET_M, MAX_GROUND_PTS } from '../core/surveyGround';
import {
  BadRow, columnLabel, Columns, DecimalMark, exampleCsv, Field, FIELD_LABEL, fieldsFor, findHeadings, guessColumns, guessDecimalMark, guessForm, guessKind,
  HEADING_SEARCH, HeadingRows, headingSpan, headingsOf, ImportKind, looksSwapped, MAX_IMPORT_STRUCTURES, nameClashes, newPoints, PlaceForm, pointsNearLines,
  readGroundRows, readStructureRows, typeCodeOf,
} from '../core/surveyImport';
import { matchTable, tableSettings, TableSettings } from '../core/importSettings';
import { Book, colName, openTable, Table } from '../core/tableRead';
import { flyToBounds } from './ImportDialog';
import { ImportSettings } from './ImportSettings';
import { Modal } from './Modal';
import { readDetails } from './StructureDetails';
import './surveyImport.css';
import { Icon } from './Icons';

// Import of survey tables (.xlsx, .csv, .txt): ground points, or structures in line
// order. The file is read in the browser, shown as read, and nothing reaches the project
// until every problem has been settled in this window.

const EVENT = 'phgrid:import-survey';
/** Open the survey import window (from any button). */
export function openSurveyImport(): void {
  window.dispatchEvent(new Event(EVENT));
}

export function SurveyImportHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => {
      useStore.getState().set({ showWelcome: false }); // never leave the window under the welcome window
      setOpen(true);
    };
    window.addEventListener(EVENT, show);
    return () => window.removeEventListener(EVENT, show);
  }, []);
  return open ? <SurveyImport onClose={() => setOpen(false)} /> : null;
}

const KINDS: { id: ImportKind; label: string }[] = [{ id: 'ground', label: 'Ground points' }, { id: 'structures', label: 'Structures' }];
const PREVIEW_ROWS = 8;
const PREVIEW_COLS = 30;
/** Farther than this from the project's structures is probably the wrong zone (m). */
const FAR = 50000;

const num = (n: number) => n.toLocaleString('en');
const count = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

function download(kind: ImportKind) {
  const url = URL.createObjectURL(new Blob([exampleCsv(kind)], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = kind === 'ground' ? 'example-ground-points.csv' : 'example-structures.csv';
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => <button key={o.id} type="button" className={value === o.id ? 'on' : ''} aria-pressed={value === o.id} onClick={() => onChange(o.id)}>{o.label}</button>)}
    </div>
  );
}

interface Done { title: string; lines: string[]; failed: string[] }

function SurveyImport({ onClose }: { onClose: () => void }) {
  const ground = useStore((s) => s.ground);
  const structures = useStore((s) => s.structures);
  const projectCrs = useStore((s) => s.crs);
  const input = useRef<HTMLInputElement>(null);
  /** The newest read; an older one that finishes later is ignored. */
  const turn = useRef(0);

  const [file, setFile] = useState<{ name: string; book: Book } | null>(null);
  const [sheet, setSheet] = useState(0);
  const [table, setTable] = useState<Table | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<Done | null>(null);

  const [kind, setKind] = useState<ImportKind>('ground');
  const [form, setForm] = useState<PlaceForm>('en');
  const [heading, setHeading] = useState<HeadingRows>({ at: -1, span: 1 });
  const [cols, setCols] = useState<Columns>({});
  const [crs, setCrs] = useState<CrsId | ''>(projectCrs === 'auto' ? '' : projectCrs);
  const [useCrs, setUseCrs] = useState(false);
  const [markSet, setMark] = useState<DecimalMark | null>(null);
  const [mode, setMode] = useState<'add' | 'replace'>('add');
  const [voltage, setVoltage] = useState<VoltageId>(() => useStore.getState().voltage);
  const [defSet, setDef] = useState('');
  const [defOfSet, setDefOf] = useState<Record<string, string>>({});
  const [link, setLink] = useState(true);
  const [prefix, setPrefix] = useState('');
  const [renamed, setRenamed] = useState<Record<number, string>>({});
  /** The unreadable rows the user agreed to leave out; any other set has to be agreed to again. */
  const [leftOut, setLeftOut] = useState('');

  // ---------------------------------------------------------------- reading the file

  const guess = (t: Table, h: HeadingRows, k?: ImportKind) => {
    const names = headingsOf(t.rows, h);
    const next = k ?? guessKind(names);
    const c = guessColumns(names, next);
    setHeading(h);
    setKind(next);
    setCols(c);
    setForm(guessForm(c));
    setMark(null);
    setRenamed({});
  };

  /** Take over saved settings, and say which of their columns this file does not have. */
  const applySettings = (s: TableSettings): string[] => {
    const m = matchTable(table!.rows, s);
    setHeading(m.heading);
    setKind(s.kind);
    setForm(s.form);
    setCols(m.columns);
    if (s.crs) setCrs(s.crs);
    setMark(s.mark ?? null);
    setRenamed({});
    return m.missing.map((c) => `${FIELD_LABEL[c.field].replace(' (m)', '')}${c.heading ? ` ("${c.heading.slice(0, 60)}")` : ' (a column without a heading)'}`);
  };

  const readSheet = async (book: Book, i: number, mine: number) => {
    const t = await book.read(i);
    if (turn.current !== mine) return;
    setSheet(i);
    setTable(t);
    guess(t, findHeadings(t.rows));
  };

  const run = async (job: (mine: number) => Promise<void>) => {
    const mine = ++turn.current;
    setBusy(true);
    setErr('');
    setTable(null);
    // let "Reading" show first: a large sheet holds the page for a moment
    await new Promise((r) => window.setTimeout(r, 30));
    try {
      await job(mine);
    } catch (e) {
      if (turn.current === mine) setErr(e instanceof Error && e.message ? e.message : 'Could not read that file');
    }
    if (turn.current === mine) setBusy(false);
  };
  useEffect(() => () => { turn.current = -1; }, []); // closed while reading

  const onFile = (f: File | undefined) => {
    if (!f) return;
    setDone(null);
    setFile(null);
    void run(async (mine) => {
      const book = await openTable(f);
      if (turn.current !== mine) return;
      setFile({ name: f.name, book });
      await readSheet(book, Math.max(0, book.sheets.findIndex((s) => !s.hidden)), mine);
    });
  };

  // ---------------------------------------------------------------- what the table says

  const names = useMemo(() => (table ? headingsOf(table.rows, heading) : []), [table, heading]);
  const data = useMemo(() => (table ? table.rows.slice(heading.at < 0 ? 0 : heading.at + heading.span) : []), [table, heading]);
  const width = useMemo(() => (table ? table.rows.reduce((m, r) => Math.max(m, r.cells.length), 0) : 0), [table]);
  const fields = useMemo(() => fieldsFor(kind, form), [kind, form]);
  /** Only the columns on show count: a latitude found earlier must not be read as well. */
  const columns = useMemo<Columns>(() => Object.fromEntries(fields.filter((f) => cols[f.field] != null).map((f) => [f.field, cols[f.field]])), [fields, cols]);
  const decimal = useMemo(() => {
    const at = fields.filter((f) => !['name', 'type', 'desc'].includes(f.field) && columns[f.field] != null).map((f) => columns[f.field]!);
    return guessDecimalMark(data, at);
  }, [data, fields, columns]);
  const mark = markSet ?? decimal.mark;
  const missing = fields.filter((f) => f.required && columns[f.field] == null);

  const defs = useMemo(() => STRUCTURE_DEFS.filter((d) => d.role === 'line' && !d.hidden && defSupports(d, voltage)), [voltage]);
  const defId = defs.some((d) => d.id === defSet) ? defSet : defs[0].id;
  // a model chosen for another voltage does not carry over
  const defOf = useMemo(() => Object.fromEntries(Object.entries(defOfSet).filter(([, id]) => defs.some((d) => d.id === id))), [defOfSet, defs]);
  const codes = useMemo(() => (kind === 'structures' && columns.type != null ? [...new Set(data.map((r) => typeCodeOf(r, columns)).filter(Boolean))] : []), [kind, data, columns]);

  const options = useMemo(() => {
    if (!table || !data.length || missing.length || !mark || (form === 'en' && !crs)) return null;
    return { columns, form, crs: crs || ('prs92-3' as CrsId), mark };
  }, [table, data, missing.length, mark, form, crs, columns]);

  const gr = useMemo(() => (options && kind === 'ground' ? readGroundRows(data, options) : null), [options, kind, data]);
  const st = useMemo(() => (options && kind === 'structures' ? readStructureRows(data, { ...options, voltage, defId, defOf, prefix, renamed, check: readDetails }) : null),
    [options, kind, data, voltage, defId, defOf, prefix, renamed]);
  const swapped = useMemo(() => !!options && looksSwapped(data, options), [options, data]);

  const clashes = useMemo(() => {
    if (!st) return new Map<number, string>();
    const m = nameClashes(st, structures);
    for (const [n, v] of Object.entries(renamed)) if (!v.trim() && st.from.includes(+n)) m.set(+n, 'Enter a name');
    return m;
  }, [st, structures, renamed]);
  // a row being renamed stays in the list while its name is typed
  const toName = useMemo(() => {
    if (!st) return [];
    return st.from.map((n, i) => ({ n, name: st.items[i].name ?? '' })).filter((r) => clashes.has(r.n) || renamed[r.n] != null);
  }, [st, clashes, renamed]);

  const fresh = useMemo(() => (gr ? (mode === 'add' ? newPoints(gr.points, ground) : gr.points) : []), [gr, mode, ground]);
  const total = fresh.length + (mode === 'add' ? ground.length : 0);

  const read = gr ?? st;
  const bad: BadRow[] = read?.bad ?? [];
  const badKey = useMemo(() => (read?.bad ?? []).map((b) => b.n).join(), [read]);
  const good = gr ? gr.points.length : st ? st.items.length : 0;
  const far = useMemo(() => {
    const p = gr ? gr.points[0] && { lng: gr.points[0][0], lat: gr.points[0][1] } : st?.items[0];
    const all = Object.values(structures);
    if (!p || !all.length) return 0;
    const d = all.reduce((m, s) => Math.min(m, distanceM(p, s)), Infinity);
    return d > FAR ? d : 0;
  }, [gr, st, structures]);

  const over = gr && total > MAX_GROUND_PTS
    ? `${mode === 'add' && ground.length ? `With the ${num(ground.length)} already in the project, this makes ${count(total, 'point')}` : `This file has ${count(total, 'point')}`}. A project holds at most ${num(MAX_GROUND_PTS)}, so nothing can be imported. Use a file with ${num(total - MAX_GROUND_PTS)} fewer.`
    : st && good > MAX_IMPORT_STRUCTURES
      ? `This file has ${count(good, 'structure')}. At most ${num(MAX_IMPORT_STRUCTURES)} can be imported at once.` : '';
  const can = !!read && good > 0 && !over && !clashes.size && (!bad.length || leftOut === badKey) && !(gr && !fresh.length);

  // ---------------------------------------------------------------- actions

  const leave = () => {
    if (!(file || busy) || done || confirm('Close without importing?')) onClose();
  };

  const setColumn = (f: Field, v: number) => {
    const next = { ...cols };
    // one column holds one value: take it from the field that had it
    for (const k of Object.keys(next) as Field[]) if (next[k] === v) delete next[k];
    if (v < 0) delete next[f];
    else next[f] = v;
    setCols(next);
  };
  const swap = () => setCols(form === 'en' ? { ...cols, e: cols.n, n: cols.e } : { ...cols, lat: cols.lng, lng: cols.lat });

  const removeGround = () => {
    if (confirm(`Remove all ${count(ground.length, 'ground point')} from this project?`)) useStore.getState().setGround([]);
  };

  const finish = (d: Done) => {
    setDone(d);
    setFile(null);
    setTable(null);
  };

  const runImport = () => {
    if (!can) return;
    const s = useStore.getState();
    const skipped = bad.length ? [`${count(bad.length, 'row')} left out because ${bad.length === 1 ? 'it' : 'they'} could not be read.`] : [];
    // before the rows, so both make one undo step
    if (useCrs && crs && form === 'en') s.setCrs(crs);
    if (gr) {
      const next = mode === 'add' ? [...s.ground, ...fresh] : fresh;
      s.setGround(next);
      const near = pointsNearLines(next, s.structures, s.spans);
      const same = gr.points.length - fresh.length;
      finish({
        title: `${count(fresh.length, 'ground point')} imported`,
        lines: [
          ...(same ? [`${count(same, 'point')} already in the project ${same === 1 ? 'was' : 'were'} not added again.`] : []),
          ...skipped,
          `Of the ${count(next.length, 'point')} now in the project:`,
          `${count(near.near, 'point')} within ${GROUND_OFFSET_M} m of a line ${near.near === 1 ? 'is' : 'are'} used as ground under it.`,
          ...(near.atEnd ? [`${count(near.atEnd, 'point')} at a structure ${near.atEnd === 1 ? 'is' : 'are'} not used: the structure's own elevation counts there.`] : []),
          ...(near.off ? [`${count(near.off, 'point')} ${near.off === 1 ? 'is' : 'are'} farther than ${GROUND_OFFSET_M} m from every line, so ${near.off === 1 ? 'it is' : 'they are'} not used.`] : []),
        ],
        failed: [],
      });
    } else if (st) {
      const { ids, failed } = s.addLine(st.items, link);
      finish({
        title: `${count(ids.length, 'structure')} imported`,
        lines: [...skipped, ...(link ? [`${count(ids.length - 1 - failed.length, 'span')} strung.`] : ['They are not strung.'])],
        failed,
      });
      const lng = st.items.map((i) => i.lng);
      const lat = st.items.map((i) => i.lat);
      flyToBounds([Math.min(...lng), Math.min(...lat), Math.max(...lng), Math.max(...lat)]);
    }
  };

  // ---------------------------------------------------------------- the window

  const pick = (
    <button type="button" className={file || done ? '' : 'primary'} onClick={() => input.current?.click()} disabled={busy}>
      {file || done ? 'Choose another file' : 'Choose a file'}
    </button>
  );
  const fieldOf = (col: number) => (Object.keys(columns) as Field[]).find((f) => columns[f] === col);

  return (
    <Modal label="Import survey" className="survey-import" onClose={leave}>
      <div className="info-head"><b>Import survey</b><button className="x" onClick={leave} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <input ref={input} type="file" accept=".xlsx,.xlsm,.csv,.txt,.xls" hidden onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />

      <div className="svi-body">
        {done && (
          <div role="status">
            <p className="svi-title">{done.title}</p>
            {done.lines.map((l, i) => <p key={i} className="small">{l}</p>)}
            {done.failed.length > 0 && (
              <div className="small svi-warn">
                <b>{count(done.failed.length, 'span')} could not be strung:</b>
                <ul>{done.failed.map((f, i) => <li key={i}>{f}</li>)}</ul>
              </div>
            )}
            <p className="small muted">Undo takes the import back.</p>
          </div>
        )}

        {!file && !done && (
          <>
            <p className="small">
              Import ground points, or structures in line order, from an Excel workbook (.xlsx) or a text table (.csv, .txt).
              You choose the columns and see what was read before anything is added.
            </p>
            <p className="small svi-links">
              <span className="muted">Download example CSV:</span>
              {KINDS.map((k) => <button key={k.id} type="button" className="link" onClick={() => download(k.id)}>{k.label}</button>)}
            </p>
          </>
        )}
        {!file && ground.length > 0 && (
          <p className="small svi-links">
            <span>This project has {count(ground.length, 'ground point')}.</span>
            <button type="button" className="link svi-remove" onClick={removeGround}>Remove all ground points</button>
          </p>
        )}
        {busy && <p className="small imp-busy" role="status">Reading the file…</p>}
        {err && <p className="small bad" role="alert">{err}</p>}

        {file && (
          <div className="imp-grid">
            <span className="muted">File</span>
            <span className="svi-file">{file.name}</span>
            {file.book.sheets.length > 1 && (
              <>
                <label htmlFor="svi-sheet" className="muted">Sheet</label>
                <select id="svi-sheet" value={sheet} disabled={busy} onChange={(e) => { const i = +e.target.value; setSheet(i); void run((mine) => readSheet(file.book, i, mine)); }}>
                  {file.book.sheets.map((s, i) => <option key={i} value={i}>{s.name}{s.hidden ? ' (hidden)' : ''}</option>)}
                </select>
              </>
            )}
            {table && table.rows.length > 0 && (
              <>
                <span className="muted">Import as</span>
                <Seg label="Import as" value={kind} options={KINDS} onChange={(k) => guess(table, heading, k)} />
                <label htmlFor="svi-head" className="muted">Headings</label>
                <select id="svi-head" value={heading.at} onChange={(e) => guess(table, +e.target.value < 0 ? { at: -1, span: 1 } : headingSpan(table.rows, +e.target.value), kind)}>
                  <option value={-1}>No headings</option>
                  {table.rows.slice(0, HEADING_SEARCH).map((r, i) => <option key={i} value={i}>Row {r.n}: {r.cells.filter((c) => c !== '').slice(0, 5).join(', ').slice(0, 60)}</option>)}
                </select>
                <span className="muted">Places as</span>
                <Seg label="Places as" value={form} options={[{ id: 'en', label: 'Easting, northing' }, { id: 'll', label: 'Latitude, longitude' }]} onChange={setForm} />
                {form === 'en' ? (
                  <>
                    <label htmlFor="svi-crs" className="muted">System</label>
                    <select id="svi-crs" value={crs} aria-invalid={!crs} onChange={(e) => setCrs(e.target.value as CrsId | '')}>
                      {!crs && <option value="">Choose the coordinate system</option>}
                      {CRS_LIST.filter((c) => c.id !== 'auto').map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </>
                ) : <><span className="muted">System</span><span>WGS 84, decimal degrees</span></>}
                {(decimal.commas || markSet) && (
                  <>
                    <label htmlFor="svi-mark" className="muted">Decimal mark</label>
                    <select id="svi-mark" value={mark ?? ''} aria-invalid={!mark} onChange={(e) => setMark(e.target.value as DecimalMark)}>
                      {!mark && <option value="">Choose: is 12,345 twelve or twelve thousand?</option>}
                      <option value=".">Point (12,345.6)</option>
                      <option value=",">Comma (12.345,6)</option>
                    </select>
                  </>
                )}
              </>
            )}
          </div>
        )}
        {table && !table.rows.length && <p className="small bad" role="alert">This sheet is empty.</p>}

        {table && table.rows.length > 0 && (
          <>
            <ImportSettings what="table" now={() => tableSettings(table.rows, heading, columns, { kind, form, crs, ...(markSet ? { mark: markSet } : {}) })} use={applySettings} />
            {form === 'en' && crs && crs !== projectCrs && (
              <label className="imp-check">
                <input type="checkbox" checked={useCrs} onChange={(e) => setUseCrs(e.target.checked)} />
                <span>Also show this project's coordinates in {CRS_BY_ID[crs].name}</span>
              </label>
            )}

            <h4>Columns</h4>
            <div className="svi-cols">
              {fields.map(({ field, required }) => (
                <label key={field}>
                  <span className="muted">{FIELD_LABEL[field]}{required ? '' : ' (optional)'}</span>
                  <select value={cols[field] ?? -1} aria-invalid={required && cols[field] == null} onChange={(e) => setColumn(field, +e.target.value)}>
                    <option value={-1}>{required ? 'Choose a column' : 'Not used'}</option>
                    {Array.from({ length: width }, (_, i) => <option key={i} value={i}>{columnLabel(i, names[i])}</option>)}
                  </select>
                </label>
              ))}
            </div>
            <p className="small muted">
              {kind === 'ground' ? 'Descriptions only help to find rows in the messages below. They are not kept with the points.'
                : 'Structures are taken in the order of the rows. Wire heights are above ground: all four or none. Without a name column they are numbered automatically.'}
            </p>

            <h4>First rows as read</h4>
            <div className="svi-scroll" tabIndex={0} role="region" aria-label="First rows as read">
              <table>
                <thead>
                  <tr>
                    <th>Row</th>
                    {Array.from({ length: Math.min(width, PREVIEW_COLS) }, (_, i) => {
                      const f = fieldOf(i);
                      return <th key={i} className={f ? 'on' : ''}>{colName(i)}{f && <span>{FIELD_LABEL[f].replace(' (m)', '')}</span>}</th>;
                    })}
                  </tr>
                </thead>
                <tbody>
                  {data.slice(0, PREVIEW_ROWS).map((r) => (
                    <tr key={r.n}>
                      <th scope="row">{r.n}</th>
                      {Array.from({ length: Math.min(width, PREVIEW_COLS) }, (_, i) => {
                        const c = r.cells[i] ?? '';
                        return <td key={i} className={typeof c === 'number' ? 'r' : ''}>{String(c).slice(0, 60)}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {width > PREVIEW_COLS && <p className="small muted">The first {PREVIEW_COLS} of {width} columns are shown here.</p>}
            {table.cut && <p className="small svi-warn">This sheet is very wide. Columns after {colName(255)} are not read.</p>}
            {table.hidden > 0 && <p className="small svi-warn">{count(table.hidden, 'row')} hidden in Excel {table.hidden === 1 ? 'is' : 'are'} read as well.</p>}

            {kind === 'structures' && (
              <>
                <h4>Structures</h4>
                <div className="imp-grid">
                  <label htmlFor="svi-volt" className="muted">Voltage</label>
                  <select id="svi-volt" value={voltage} onChange={(e) => setVoltage(e.target.value as VoltageId)}>
                    {Object.values(VOLTAGES).map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                  </select>
                  <label htmlFor="svi-def" className="muted">Model</label>
                  <select id="svi-def" value={defId} onChange={(e) => setDef(e.target.value)}>
                    {defs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </div>
                {codes.length > 0 && (
                  <details className="svi-codes">
                    <summary>Choose the model per type code ({num(codes.length)})</summary>
                    <div className="svi-cols">
                      {codes.slice(0, 100).map((c) => (
                        <label key={c}>
                          <span className="muted">{c}</span>
                          <select value={Object.prototype.hasOwnProperty.call(defOf, c) ? defOf[c] : ''} onChange={(e) => setDefOf(Object.fromEntries([...Object.entries(defOfSet).filter(([k]) => k !== c), ...(e.target.value ? [[c, e.target.value]] : [])]))}>
                            <option value="">Same as above</option>
                            {defs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                          </select>
                        </label>
                      ))}
                    </div>
                    {codes.length > 100 && <p className="small muted">The first 100 codes are listed. The others use the model above.</p>}
                  </details>
                )}
                <label className="imp-check">
                  <input type="checkbox" checked={link} onChange={(e) => setLink(e.target.checked)} />
                  <span>String the structures in this order</span>
                </label>
              </>
            )}
            {kind === 'ground' && ground.length > 0 && (
              <>
                <h4>Points in the project ({num(ground.length)})</h4>
                <div className="imp-grid svi-one">
                  <Seg label="Points in the project" value={mode} options={[{ id: 'add', label: 'Keep and add' }, { id: 'replace', label: 'Replace all' }]} onChange={setMode} />
                </div>
              </>
            )}

            <h4>Check</h4>
            <div aria-live="polite">
              {!data.length && <p className="small bad">There are no rows below the headings.</p>}
              {missing.length > 0 && <p className="small bad">Choose the column for: {missing.map((f) => FIELD_LABEL[f.field].replace(' (m)', '')).join(', ')}.</p>}
              {form === 'en' && !crs && <p className="small bad">Choose the coordinate system of the file.</p>}
              {!missing.length && !mark && <p className="small bad">Choose the decimal mark: numbers like 12,345 can be read two ways.</p>}
              {swapped && (
                <p className="small svi-warn svi-links">
                  <span>{form === 'en' ? 'Easting and northing' : 'Latitude and longitude'} look swapped: the values only fit the other way round.</span>
                  <button type="button" className="link" onClick={swap}>Swap them</button>
                </p>
              )}
              {read && <p className="small">{count(good, kind === 'ground' ? 'ground point' : 'structure')} can be imported.</p>}
              {gr && gr.points.length > fresh.length && <p className="small">{count(gr.points.length - fresh.length, 'point')} already in the project will not be added again.</p>}
              {over && <p className="small bad">{over}</p>}
              {read && read.outside > 0 && crs && <p className="small svi-warn">{count(read.outside, 'row')} outside the area {CRS_BY_ID[crs].name} is meant for. Check the coordinate system.</p>}
              {far > 0 && <p className="small svi-warn">The first row is {num(Math.round(far / 1000))} km from the nearest structure of this project. Check the coordinate system.</p>}
              {st && st.noElev > 0 && <p className="small">{count(st.noElev, 'structure')} without an elevation: the terrain model will be used.</p>}
              {st && st.cut > 0 && <p className="small svi-warn">{count(st.cut, 'name')} longer than {MAX_NAME} characters will be shortened.</p>}
            </div>

            {st && (toName.length > 0 || prefix) && (
              <div className="svi-names">
                {clashes.size > 0
                  ? <p className="small bad">{count(clashes.size, 'name')} cannot be used. Names must be unique: change them here, or put something before every name.</p>
                  : <p className="small">All names can be used.</p>}
                <label className="svi-name">
                  <span className="muted">Before every name</span>
                  <input value={prefix} maxLength={20} onChange={(e) => setPrefix(e.target.value)} />
                </label>
                <div className="svi-list">
                  {toName.slice(0, 50).map((r) => (
                    <label key={r.n} className="svi-name">
                      <span className="muted">Row {r.n}</span>
                      <input value={renamed[r.n] ?? r.name} maxLength={MAX_NAME} aria-invalid={clashes.has(r.n)} onChange={(e) => setRenamed({ ...renamed, [r.n]: e.target.value })} />
                      <span className="bad">{clashes.get(r.n) ?? ''}</span>
                    </label>
                  ))}
                </div>
                {toName.length > 50 && <p className="small muted">The first 50 are listed.</p>}
              </div>
            )}

            {bad.length > 0 && (
              <div className="svi-bad">
                <p className="small bad">{count(bad.length, 'row')} cannot be read{bad.length > 5 ? '. The first 5' : ''}:</p>
                <ul className="small">{bad.slice(0, 5).map((b) => <li key={b.n}>Row {b.n}: {b.why}</li>)}</ul>
                {good > 0 && (
                  <label className="imp-check">
                    <input type="checkbox" checked={leftOut === badKey} onChange={(e) => setLeftOut(e.target.checked ? badKey : '')} />
                    <span>
                      Import without {bad.length === 1 ? 'this row' : `these ${num(bad.length)} rows`}
                      {kind === 'structures' && link ? '. The structures before and after a missing row are strung to each other' : ''}
                    </span>
                  </label>
                )}
              </div>
            )}
          </>
        )}
      </div>

      <div className="info-actions imp-actions">
        {pick}
        {file && <button type="button" className="primary" onClick={runImport} disabled={!can}>Import</button>}
        <button type="button" className={done ? 'primary' : ''} onClick={done ? onClose : leave}>{done ? 'Close' : 'Cancel'}</button>
      </div>
    </Modal>
  );
}
