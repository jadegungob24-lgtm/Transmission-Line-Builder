import writeXlsxFile from 'write-excel-file/browser';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { addProjects } from '../core/cloud';
import { useTerrain } from '../core/elevations';
import { headCell, numCell, strCell } from '../core/excel';
import {
  Change, compareRevisions, Comparison, comparisonTable, Kind, KIND_LABEL, KINDS, makeRevision, MAX_REV_BY, MAX_REV_NAME, MAX_REV_NOTE, nameProblemOf, nextRevName, quantityDiff, quantityText, Revision, STATUS_WORD, systemsNote, withSheetRow,
} from '../core/revisions';
import { MAX_REVISIONS } from '../core/sheetInfo';
import { editDirty, newId, storeParts, useStore } from '../core/store';
import { showOnMap, useCheckList } from './Checks';
import { Icon } from './Icons';
import { setLayout, showMap } from './layout';
import { Modal } from './Modal';
import { listRevisions, loadRevision, removeRevision, RevisionHead, saveRevision } from './revisionStore';
import './lineSettings.css';
import './projectDialogs.css';
import './revisions.css';

// Named revisions: saving one, the list, and what differs between two of them or one and the
// project as it is now. The working is in core/revisions.ts, the storage in revisionStore.ts.

const NOW = 'now';
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const metres = (v: number) => `${v.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} m`;
const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Please try again.');
const wait = (ms: number) => new Promise((ok) => { window.setTimeout(ok, ms); });

/** What keeps the project from being compared or kept as it is, or null. */
function notReady(): string | null {
  const s = useStore.getState();
  if (s.movingId) return 'A structure is being moved. Put it down first.';
  if (editDirty(s)) return 'A structure has changes in the Properties panel that are not saved. Save or cancel them first.';
  return null;
}
/** The project as it is now with its results, once the checks are done with it. `live` = whether it is still wanted. */
async function projectNow(about: { name: string; note?: string; by?: string }, live: () => boolean): Promise<Revision | null> {
  for (;;) {
    const wrong = notReady();
    if (wrong) throw new Error(wrong);
    const before = useStore.getState();
    // a change shows as pending only after it was drawn, so look twice with the same project
    await wait(60);
    if (!live()) return null;
    const s = useStore.getState();
    const list = useCheckList.getState();
    if (list.pending || useTerrain.getState().busy || (['structures', 'spans', 'design', 'crossings', 'zones', 'notes', 'crs', 'ground', 'explorer'] as const).some((k) => s[k] !== before[k])) { await wait(150); continue; }
    return makeRevision(s, list.checks, about);
  }
}

export function Revisions() {
  const project = useStore((s) => s.projectId);
  const [heads, setHeads] = useState<RevisionHead[] | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const [pair, setPair] = useState<[string, string] | null>(null);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const close = () => setLayout({ dialog: null });
  const refresh = async () => {
    try { setHeads(await listRevisions(project)); setWrong(null); } catch (e) { setHeads([]); setWrong(messageOf(e)); }
  };
  useEffect(() => { void refresh(); }, [project]); // eslint-disable-line react-hooks/exhaustive-deps
  const title = pair ? 'Compare revisions' : 'Revisions';
  return (
    <Modal label={title} className="line-settings pd-win rev-win" onClose={() => (pair ? setPair(null) : close())}>
      <div className="info-head"><b>{title}</b><button className="x" onClick={close} title="Close" aria-label="Close"><Icon name="close" /></button></div>
      {pair && heads ? <Compare heads={heads} pair={pair} setPair={setPair} close={close} />
        : <List heads={heads} wrong={wrong} msg={msg} setMsg={setMsg} refresh={refresh} compare={(a, b) => { setMsg(null); setPair([a, b]); }} close={close} />}
    </Modal>
  );
}

// ------------------------------------------------------------------ the list

function List({ heads, wrong, msg, setMsg, refresh, compare, close }: {
  heads: RevisionHead[] | null; wrong: string | null; msg: { text: string; ok: boolean } | null; setMsg: (m: { text: string; ok: boolean } | null) => void;
  refresh: () => Promise<void>; compare: (a: string, b: string) => void; close: () => void;
}) {
  const id = useId();
  const project = useStore((s) => s.projectId);
  const projectName = useStore((s) => s.projects.find((p) => p.id === s.projectId)?.name ?? 'Project');
  const empty = useStore((s) => !Object.keys(s.structures).length);
  const pending = useCheckList((s) => s.pending);
  const reading = useTerrain((s) => s.busy);
  const names = useMemo(() => (heads ?? []).map((h) => h.name), [heads]);
  /** null = not touched yet: the next free name. */
  const [typed, setTyped] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [by, setBy] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const live = useLive();
  const name = typed ?? (heads ? nextRevName(names) : '');
  const problem = nameProblemOf(name, names);

  const act = async (f: () => Promise<string | null>) => {
    setBusy(true);
    setMsg(null);
    try {
      const done = await f();
      if (live() && done) setMsg({ text: done, ok: true });
    } catch (e) {
      if (live()) setMsg({ text: messageOf(e), ok: false });
    }
    if (live()) setBusy(false);
  };
  // the button that was pressed is off while the work runs, or gone: the keyboard goes on from the name
  const nameBox = useRef<HTMLInputElement>(null);
  const worked = useRef(false);
  useEffect(() => {
    if (busy) worked.current = true;
    else if (worked.current) { worked.current = false; if (document.activeElement === document.body) nameBox.current?.focus(); }
  }, [busy]);
  const save = () => {
    if (busy || !heads) return;
    if (problem) return setTried(true);
    void act(async () => {
      const r = await projectNow({ name: name.trim(), note, by }, live);
      if (!r) return null;
      await saveRevision(project, r);
      if (!live()) return null;
      await refresh();
      setTyped(null);
      setNote('');
      setTried(false);
      return `Saved "${r.name}".`;
    });
  };
  const openCopy = (h: RevisionHead) => act(async () => {
    const r = await loadRevision(project, h.id);
    if (!live()) return null;
    const wrongNow = notReady();
    if (wrongNow) throw new Error(wrongNow);
    const copy = newId('p');
    if (!storeParts(copy, `${projectName}, ${r.name}`, { project: JSON.stringify({ version: 1, ...r.data }), overlays: null, rulers: null })) throw new Error('There is no room left in this browser for another project. Nothing was changed.');
    addProjects([copy]);
    useStore.getState().openProject(copy);
    close();
    return null;
  });
  const remove = (h: RevisionHead) => {
    if (!confirm(`Delete the revision "${h.name}" of ${when(h.date)}? This cannot be undone. The project itself stays as it is.`)) return;
    void act(async () => { await removeRevision(project, h.id); await refresh(); return `Deleted "${h.name}".`; });
  };
  const toSheets = (h: RevisionHead) => {
    const s = useStore.getState();
    const { rows, row, dropped, shortened } = withSheetRow(s.sheet.revisions, h);
    const line = (r: typeof row) => `${r.rev || '(no revision)'} | ${r.text || '(no text)'} | ${r.date || '(no date)'}`;
    const ask = [
      ...(s.sheet.revisions.some((r) => r.rev === row.rev) ? [`The table already has a row for "${row.rev}".`] : []),
      ...(shortened ? ['The name or note is too long for the sheet and is shortened.'] : []),
      ...(dropped.length ? [`The sheets have room for ${MAX_REVISIONS} rows, so the oldest one drops out:\n${dropped.map(line).join('\n')}`] : []),
    ];
    if (ask.length && !confirm(`${ask.join('\n\n')}\n\nAdd this row to the revision table of the sheets?\n${line(row)}`)) return;
    s.setSheet({ revisions: rows });
    setMsg({ text: `Added "${row.rev}" to the revision table of the sheets.`, ok: true });
  };

  return (
    <>
      <div className="ls-body">
        <p className="muted small">
          A revision is a copy of the project with its check results and quantities, as they are when you save it. It cannot be changed afterwards.
          Revisions are kept in this browser only. They are not in your account. To move or keep them elsewhere, include them in a backup.
        </p>
        <h4>Save a revision</h4>
        <div className="imp-grid pd-grid">
          <label htmlFor={`${id}n`}>Name</label>
          <div>
            <input ref={nameBox} id={`${id}n`} maxLength={MAX_REV_NAME} value={name} aria-invalid={tried && !!problem} aria-describedby={`${id}e`} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
            {tried && problem && <p id={`${id}e`} className="small bad" role="alert">{problem}.</p>}
          </div>
          <label htmlFor={`${id}t`}>Note</label>
          <input id={`${id}t`} maxLength={MAX_REV_NOTE} value={note} placeholder="What changed, or what it was issued for" onChange={(e) => setNote(e.target.value)} />
          <label htmlFor={`${id}b`}>By</label>
          <input id={`${id}b`} maxLength={MAX_REV_BY} value={by} placeholder="Not entered" onChange={(e) => setBy(e.target.value)} />
        </div>
        <div className="rev-save">
          <button className="btn" onClick={save} disabled={busy || empty || !heads || !!wrong}>Save revision</button>
          <span className="muted small">{empty ? 'There are no structures to keep yet.' : pending || reading ? 'The checks are still running. Saving waits until they are done.' : 'Drawings, ruler lines and the client logo are not kept in a revision.'}</span>
        </div>

        <h4>Saved revisions</h4>
        {wrong ? <p className="ls-warn small" role="alert">{wrong}</p> : !heads ? <p className="muted small">Reading…</p> : heads.length === 0 ? <p className="muted small">None yet.</p> : (
          <ul className="pd-list">
            {heads.map((h, i) => (
              <li key={h.id}>
                <div className="pd-what">
                  <b>{h.name}</b><span className="muted small">{when(h.date)}{h.by && `, by ${h.by}`}</span>
                  {h.note && <p className="small">{h.note}</p>}
                  <p className="muted small">{h.structures.toLocaleString()} structure{h.structures === 1 ? '' : 's'}, {metres(h.lineM)} of line</p>
                </div>
                <div className="pd-acts">
                  <button className="btn" disabled={busy} onClick={() => compare(h.id, NOW)} aria-label={`Compare ${h.name} with now`}>Compare with now</button>
                  {heads.length > 1 && <button className="btn" disabled={busy} onClick={() => (heads[i + 1] ? compare(heads[i + 1].id, h.id) : compare(h.id, heads[i - 1].id))} aria-label={`Compare ${h.name} with another revision`}>Compare with another…</button>}
                  <button className="btn" disabled={busy} onClick={() => void openCopy(h)} aria-label={`Open ${h.name} as a new project`} title="Makes a copy. This project stays as it is">Open as a new project</button>
                  <button className="btn" disabled={busy} onClick={() => toSheets(h)} aria-label={`Fill the sheet revision row with ${h.name}`} title="Adds the name, note and date to the revision table of the plan and profile sheets">Fill the sheet revision row</button>
                  <button className="btn bad" disabled={busy} onClick={() => remove(h)} aria-label={`Delete ${h.name}`}>Delete…</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="info-actions imp-actions">
        <span className={`small ${msg ? (msg.ok ? 'ok' : 'bad') : 'muted'}`} role="status">{msg?.text ?? (busy ? 'Working…' : '')}</span>
        <button className="primary" onClick={close}>Close</button>
      </div>
    </>
  );
}

/** Whether the part of the window that asked is still there. */
function useLive(): () => boolean {
  const [box] = useState({ on: true });
  useEffect(() => { box.on = true; return () => { box.on = false; }; }, [box]);
  return () => box.on;
}

// ------------------------------------------------------------------ comparing

function Compare({ heads, pair, setPair, close }: { heads: RevisionHead[]; pair: [string, string]; setPair: (p: [string, string] | null) => void; close: () => void }) {
  const project = useStore((s) => s.projectId);
  const [state, setState] = useState<{ of: unknown; c?: Comparison; wrong?: string }>({ of: null });
  const [saving, setSaving] = useState(false);
  const [fileWrong, setFileWrong] = useState(false);
  const nameOf = (id: string) => (id === NOW ? 'Now' : heads.find((h) => h.id === id)?.name ?? 'Deleted');
  useEffect(() => {
    let live = true;
    const read = (id: string) => (id === NOW ? projectNow({ name: 'Now' }, () => live) : loadRevision(project, id));
    void (async () => {
      try {
        const [a, b] = [await read(pair[0]), await read(pair[1])];
        if (live && a && b) setState({ of: pair, c: compareRevisions(a, b) });
      } catch (e) {
        if (live) setState({ of: pair, wrong: messageOf(e) });
      }
    })();
    return () => { live = false; };
  }, [pair, project]);
  const { c, wrong } = state.of === pair ? state : {} as typeof state;

  const pick = (side: 0 | 1, label: string) => (
    <label>
      <span className="muted">{label}</span>
      <select value={pair[side]} onChange={(e) => setPair(side ? [pair[0], e.target.value] : [e.target.value, pair[1]])}>
        <option value={NOW}>Now, the open project</option>
        {heads.map((h) => <option key={h.id} value={h.id}>{h.name}, {when(h.date)}</option>)}
      </select>
    </label>
  );
  const toExcel = async () => {
    if (!c) return;
    setSaving(true);
    setFileWrong(false);
    try {
      const s = useStore.getState();
      const name = s.projects.find((p) => p.id === s.projectId)?.name ?? 'Project';
      const [head, ...rows] = comparisonTable(c);
      const data = [
        [strCell(`${name}: ${nameOf(pair[0])} compared with ${nameOf(pair[1])}`, { align: 'left', fontWeight: 'bold' })],
        [strCell(c.systems ? systemsNote(c.systems) : c.same ? 'No differences' : null, { align: 'left' })],
        head.map((q) => headCell(String(q))),
        ...rows.map((r) => r.map((q) => (typeof q === 'number' ? numCell(q, Number.isInteger(q) ? '0' : '0.00') : strCell(q || null, { align: 'left', wrap: true })))),
      ];
      const file = `${name} - ${nameOf(pair[0])} and ${nameOf(pair[1])}`.replace(/[\\/:*?"<>|]+/g, ' ').trim();
      await writeXlsxFile([{ data, sheet: 'Comparison', orientation: 'landscape', stickyRowsCount: 3, columns: [16, 46, 34, 30, 30, 30].map((width) => ({ width })) }] as Parameters<typeof writeXlsxFile>[0], { fontFamily: 'Calibri', fontSize: 10 }).toFile(`${file}.xlsx`);
    } catch {
      setFileWrong(true);
    }
    setSaving(false);
  };

  return (
    <>
      <div className="ls-body">
        <div className="ls-line rev-pick">{pick(0, 'Old')}{pick(1, 'New')}<button className="btn" onClick={() => setPair([pair[1], pair[0]])}>Swap</button></div>
        {wrong ? <p className="ls-warn small" role="alert">{wrong}</p> : !c ? <p className="muted small" role="status">{pair.includes(NOW) ? 'Comparing. This waits until the checks of the project are done…' : 'Comparing…'}</p>
          : <Differences key={pair.join()} c={c} close={close} />}
      </div>
      <div className="info-actions imp-actions">
        {fileWrong && <span className="small bad" role="alert">The file could not be made. Please try again.</span>}
        <button onClick={() => setPair(null)}>Back to the list</button>
        <button onClick={() => void toExcel()} disabled={!c || saving}>{saving ? 'Exporting…' : 'Excel'}</button>
        <button className="primary" onClick={close}>Close</button>
      </div>
    </>
  );
}

type Part = Kind | 'quantities';
const PARTS: Part[] = ['structures', 'spans', 'quantities', 'checks', 'criteria', 'wires', 'other'];
const PART_LABEL: Record<Part, string> = { ...KIND_LABEL, quantities: 'Quantities' };
/** Rows shown of a long table, and added by "Show more". */
const FIRST = 100;
const MORE = 400;

function Differences({ c, close }: { c: Comparison; close: () => void }) {
  const [off, setOff] = useState<ReadonlySet<Part>>(new Set());
  const [every, setEvery] = useState(false);
  const by = useMemo(() => Object.fromEntries(KINDS.map((k) => [k, c.changes.filter((q) => q.kind === k)])) as Record<Kind, Change[]>, [c]);
  const differing = c.quantities.filter((q) => q.differs);
  const n = (p: Part) => (p === 'quantities' ? differing.length : by[p].length);
  const quantities = every ? c.quantities : differing;
  const toggle = (p: Part) => setOff((was) => { const next = new Set(was); if (!next.delete(p)) next.add(p); return next; });
  return (
    <>
      {c.systems && <p className="ls-warn small">{systemsNote(c.systems)}</p>}
      {c.same ? <p className="pd-result ok" role="status"><Icon name="done" /> <b>No differences</b></p> : (
        <dl className="ls-std rev-counts">{c.counts.filter((q) => q.n > 0).map((q) => <div key={q.label}><dt>{q.label}</dt><dd>{q.n.toLocaleString()}</dd></div>)}</dl>
      )}
      <h4>Check results</h4>
      <div className="ls-scroll rev-t" role="region" aria-label="Check results" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Result</th><th scope="col" className="r">Old</th><th scope="col" className="r">New</th><th scope="col" className="r">Difference</th></tr></thead>
          <tbody>{c.findings.map((q) => <tr key={q.status}><td>{STATUS_WORD[q.status]}</td><td className="r">{q.old}</td><td className="r">{q.new}</td><td className="r">{q.new === q.old ? '0' : `${q.new > q.old ? '+' : '−'}${Math.abs(q.new - q.old)}`}</td></tr>)}</tbody>
        </table>
      </div>
      <div className="rev-filter" role="group" aria-label="Show changes of">
        {PARTS.map((p) => <button key={p} className="btn" aria-pressed={!off.has(p)} disabled={!n(p) && p !== 'quantities'} title={`${off.has(p) ? 'Show' : 'Hide'}: ${PART_LABEL[p]}`} onClick={() => toggle(p)}><Icon name={off.has(p) ? 'eyeOff' : 'eye'} />{PART_LABEL[p]} <b>{n(p)}</b></button>)}
      </div>
      {PARTS.filter((p) => !off.has(p) && (p === 'quantities' || n(p) > 0)).map((p) => (
        <section key={p} aria-label={PART_LABEL[p]}>
          <h4>{PART_LABEL[p]}</h4>
          {p !== 'quantities' ? <Changes rows={by[p]} label={PART_LABEL[p]} close={close} /> : (
            <>
              <label className="imp-check small"><input type="checkbox" checked={every} onChange={(e) => setEvery(e.target.checked)} /><span>Show the quantities that did not change too</span></label>
              {!quantities.length ? <p className="muted small">No quantity changed.</p> : (
                <div className="ls-scroll rev-t" role="region" aria-label="Quantities" tabIndex={0}>
                  <table>
                    <thead><tr><th scope="col">Item</th><th scope="col" className="r">Old</th><th scope="col" className="r">New</th><th scope="col" className="r">Difference</th></tr></thead>
                    <tbody>{quantities.map((q) => <tr key={q.key}><td>{q.label}</td><td className="r">{quantityText(q, 'old')}</td><td className="r">{quantityText(q, 'new')}</td><td className="r">{quantityDiff(q)}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
              <p className="muted small">Hardware and wires are the quantities of all lines added together. They are worked out only when the project has quantity rules. Fields that are not entered count as 0.</p>
            </>
          )}
        </section>
      ))}
      <p className="muted small">Not compared: drawings, ruler lines, the client logo, folders, moved labels and what is hidden on the map.</p>
    </>
  );
}

/** Go to what a row is about, when the open project still has it. */
function goTo(sel: NonNullable<Change['sel']>, close: () => void) {
  const s = useStore.getState();
  const id = sel.ids.find((q) => (sel.kind === 'span' ? s.spans : s.structures)[q]);
  if (!id) return;
  close();
  showMap();
  showOnMap({ kind: sel.kind, id });
}

function Changes({ rows, label, close }: { rows: Change[]; label: string; close: () => void }) {
  const [max, setMax] = useState(FIRST);
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const there = (q: Change) => !!q.sel?.ids.some((id) => (q.sel!.kind === 'span' ? spans : structures)[id]);
  return (
    <>
      <div className="ls-scroll rev-t" role="region" aria-label={label} tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Object or value</th><th scope="col">What</th><th scope="col">Old</th><th scope="col">New</th><th scope="col">Difference</th></tr></thead>
          <tbody>
            {rows.slice(0, max).map((q) => (
              <tr key={q.key}>
                <td className="rev-wrap">{there(q) ? <button className="link" title="Go to it on the map" onClick={() => goTo(q.sel!, close)}>{q.what}</button> : q.what}</td>
                <td className="rev-wrap">{q.item || 'Changed'}</td><td className="rev-wrap">{q.old}</td><td className="rev-wrap">{q.new}</td><td className="rev-wrap">{q.diff}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > max && <button className="btn rev-more" onClick={() => setMax(max + MORE)}>Show more ({rows.length - max} left)</button>}
    </>
  );
}
