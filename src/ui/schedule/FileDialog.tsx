import { useState } from 'react';
import { structureTag, useStore } from '../../core/store';
import { openTable } from '../../core/tableRead';
import { Icon } from '../Icons';
import { Modal } from '../Modal';
import { COL_BY_ID, Row } from './columns';
import { Plan, planEdits, savePlan } from './edits';
import { FileRead, readFile } from './files';

const LISTED = 8;
const list = (names: string[]) => `${names.slice(0, LISTED).join(', ')}${names.length > LISTED ? ` and ${(names.length - LISTED).toLocaleString()} more` : ''}`;

/** Typed values from an Excel or CSV file into structures that are already in the project. Nothing changes until Update. */
export function FileDialog({ rows, onClose, onDone }: { rows: Row[]; onClose: () => void; onDone: (text: string) => void }) {
  const [state, setState] = useState<{ name: string; busy?: boolean; error?: string; read?: FileRead; plan?: Plan; base?: unknown } | null>(null);
  const open = async (f: File | undefined) => {
    if (!f) return;
    setState({ name: f.name, busy: true });
    try {
      const book = await openTable(f);
      const read = readFile(await book.read(Math.max(0, book.sheets.findIndex((s) => !s.hidden))), rows);
      setState({ name: f.name, read, plan: await planEdits(read.edits), base: useStore.getState().structures });
    } catch (e) {
      setState({ name: f.name, error: e instanceof Error ? e.message : 'This file could not be read' });
    }
  };
  const p = state?.plan;
  const q = state?.read;
  const n = p ? Object.keys(p.patches).length : 0;
  const apply = async () => {
    // the ground may have been read meanwhile: work it out again on the project as it is now
    const now = state!.base === useStore.getState().structures ? p! : await planEdits(q!.edits);
    savePlan(now);
    onDone(`${now.changed.toLocaleString()} values updated from ${state!.name}. Ctrl+Z takes it back.`);
    onClose();
  };
  return (
    <Modal label="Update from a file" className="sg-file" onClose={onClose}>
      <div className="info-head"><b>Update from a file</b><button className="x" onClick={onClose} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <p>Changes structures that are already here, matched by their number. The headings have to be the ones of the schedule, so the easiest is to export the rows and columns first, edit that file, and open it here.</p>
      <label className="btn sg-choose"><Icon name="importFile" /> {state ? 'Choose another file' : 'Choose an Excel or CSV file'}<input type="file" accept=".xlsx,.csv,.txt" onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ''; }} /></label>
      {state?.busy && <p className="muted">Reading {state.name}…</p>}
      {state?.error && <p className="bad" role="alert">{state.name}: {state.error}.</p>}
      {p && q && (
        <div className="sg-found">
          <p><b>{state!.name}</b>: {p.changed.toLocaleString()} value{p.changed === 1 ? '' : 's'} to change on {n.toLocaleString()} of the {q.found.toLocaleString()} structures found.</p>
          {q.missing.length > 0 && <p className="bad">Not in this project: {list(q.missing)}.</p>}
          {q.twice.length > 0 && <p className="bad">More than once in the file, only the first is used: {list(q.twice)}.</p>}
          {q.calculated.length > 0 && <p className="muted">Calculated here, so not read: {list(q.calculated)}.</p>}
          {q.unknown.length > 0 && <p className="muted">Headings not recognised: {list(q.unknown)}.</p>}
          {p.refused.length > 0 && (
            <>
              <p className="bad">{p.refused.length.toLocaleString()} value{p.refused.length === 1 ? ' is' : 's are'} not accepted and will be left out:</p>
              <ul>{p.refused.slice(0, LISTED).map((r, i) => <li key={i}>{structureTag(useStore.getState().structures[r.id])}, {COL_BY_ID[r.col].label}: {r.why}</li>)}{p.refused.length > LISTED && <li>and {(p.refused.length - LISTED).toLocaleString()} more</li>}</ul>
            </>
          )}
          <p className="muted small">Empty cells in the file leave the project as it is.</p>
        </div>
      )}
      <div className="info-actions">
        {p && <button className="primary" disabled={!n} onClick={() => void apply()}>Update {n.toLocaleString()} structure{n === 1 ? '' : 's'}</button>}
        <button onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
