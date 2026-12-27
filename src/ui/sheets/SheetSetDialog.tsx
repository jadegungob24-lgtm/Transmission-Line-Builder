import { useId, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { drawingNo, endsOf, issueText, lastNo, LineEnds, MAX_NUMBER, MAX_SHEETS, numbersText, putSet, SheetSet, stretchOf } from '../../core/sheetSets';
import { useStore } from '../../core/store';
import type { NotedProfile } from '../../network/lineNotes';
import { chainage } from '../../network/profile';
import { Icon } from '../Icons';
import { Modal } from '../Modal';
import type { PlacedCrossing } from '../profile/draw';
import { countSheets, manySheets, mostOverlap, planSheets } from './plan';
import { draftOf, NumberKey, readDraft } from './setDraft';
import '../lineSettings.css';
import '../projectDialogs.css';

// The sheet set of one line: which part of it is drawn, how it is cut, and how the sheets are numbered.

export function SheetSetDialog({ line, at, name, set, profile, crossings, onClose }: {
  line: LineEnds; at: string; name: string; set?: SheetSet; profile: NotedProfile; crossings: PlacedCrossing[]; onClose: () => void;
}) {
  const id = useId();
  const sheet = useStore((s) => s.sheet);
  const [projectId] = useState(() => useStore.getState().projectId);
  const on = useMemo(() => ({ at, ends: endsOf(line).ends, stations: profile.stations, length: profile.length }), [at, line, profile]);
  const [first] = useState(() => draftOf(set, on));
  const [d, setD] = useState(first);
  const [tried, setTried] = useState(false);
  const read = useMemo(() => readDraft(d, set, on), [d, set, on]);
  const bad = Object.keys(read.errors) as NumberKey[];
  const count = useMemo(() => (bad.length ? 0 : countSheets(profile, sheet, read.set)), [read, profile, sheet]); // eslint-disable-line react-hooks/exhaustive-deps
  const tooMany = count > MAX_SHEETS;
  const plan = useMemo(() => (bad.length || tooMany ? null : planSheets(profile, crossings, sheet, read.set)), [read, profile, crossings, sheet]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = JSON.stringify(d) !== JSON.stringify(first);
  const leave = () => { if (!changed || confirm('Close without saving the sheet set?')) onClose(); };
  const store = (next: SheetSet | null) => {
    const s = useStore.getState();
    // another project was opened behind the window
    if (s.projectId !== projectId) { alert('Another project was opened in the meantime, so nothing was saved.'); onClose(); return; }
    s.setSheet({ sets: putSet(s.sheet.sets, line, next, set) });
    onClose();
  };
  const save = () => {
    if (bad.length) { setTried(true); document.getElementById(id + bad[0])?.focus(); return; }
    if (tooMany) { document.getElementById(`${id}length`)?.focus(); return; }
    store(read.set);
  };
  const remove = () => { if (confirm(`Remove the sheet set of ${name}?${set?.issued ? ' The record of what was issued goes with it.' : ''} The whole line is then drawn, numbered from 1.`)) store(null); };

  const field = (k: NumberKey, label: string, hint: string, unit = '') => {
    const wrong = (tried || d[k] !== first[k]) && read.errors[k];
    return (
      <>
        <label htmlFor={id + k}>{label}{unit && <span className="muted"> ({unit})</span>}</label>
        <div>
          <input id={id + k} inputMode={k === 'start' || k === 'end' ? undefined : 'decimal'} maxLength={16} value={d[k]} placeholder={hint} aria-invalid={!!wrong} aria-describedby={wrong ? `${id + k}e` : undefined} onChange={(e) => setD({ ...d, [k]: e.target.value })} />
          {wrong && <p id={`${id + k}e`} className="bad small">{wrong}</p>}
        </div>
      </>
    );
  };
  const tick = (k: 'match' | 'keyPlan' | 'printMark' | 'keepIssued', label: string) => (
    <label><input type="checkbox" checked={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.checked })} /><span>{label}</span></label>
  );
  const n = plan?.sheets.length ?? 0;
  const half = read.set.overlap == null || bad.length ? null : mostOverlap(profile, sheet, read.set);
  const metres = (v: number) => `${(+v.toFixed(1)).toLocaleString('en-US')} m`;
  const lost = set ? stretchOf(set, on.stations, on.length).problem : undefined;
  const tooFew = plan && read.set.total != null && read.set.total < lastNo(read.set, n);

  return createPortal(
    <Modal label="Sheet set" className="line-settings pd-win" onClose={leave}>
      <div className="info-head"><b>Sheet set of {name}</b><button className="x" onClick={leave} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <div className="ls-body">
        <p className="muted small">Saved with the project for this line. An empty field keeps the usual value, shown in grey. Paper, scales and texts are set for all lines together.</p>

        <h4>Part of the line</h4>
        {lost && (
          <p className="ls-warn small">
            <Icon name="warning" /> {lost} It was {set!.start != null ? chainage(set!.start, 2) : 'the beginning'} to {set!.end != null ? chainage(set!.end, 2) : 'the end'}. Left empty, the set is for the whole line.
          </p>
        )}
        <div className="imp-grid pd-grid">
          {field('start', 'Start station', 'Beginning of the line', 'm')}
          {field('end', 'End station', `End of the line, ${chainage(profile.length, 2)}`, 'm')}
          {field('length', 'Length on each sheet', 'By the horizontal scale', 'm')}
          {field('overlap', 'Overlap between sheets', 'At least 25', 'm')}
        </div>
        {half != null && read.set.overlap! > half && <p className="ls-warn small" role="status"><Icon name="warning" /> At most half of a sheet can overlap, so {metres(half)} is used instead of {metres(read.set.overlap!)}.</p>}
        <p className="muted small">With an end of its own, a last sheet that would show less than a fifth of its width starts earlier, so its overlap is larger.</p>

        <h4>Numbers</h4>
        <div className="imp-grid pd-grid">
          {field('first', 'First sheet number', '1')}
          {field('total', 'Total number of sheets', plan ? String(lastNo(read.set, n)) : 'Number of the last sheet')}
          <label htmlFor={`${id}number`}>Drawing number</label>
          <div>
            <input id={`${id}number`} maxLength={MAX_NUMBER} value={d.number} placeholder={sheet.drawingNo || 'As in the sheet details'} onChange={(e) => setD({ ...d, number: e.target.value })} />
            <p className="muted small">{'{n} stands for the sheet number, {nn} or {nnn} for the number with zeros before it. Without one of these the number is added at the end.'}</p>
          </div>
        </div>

        <h4>On the sheets</h4>
        <div className="pd-parts">
          {tick('match', 'Match lines at both edges, with the number of the next sheet and the station')}
          {tick('keyPlan', 'Key plan of the whole line, with the part on the sheet marked')}
          {tick('printMark', 'Print the mark: write on the paper of a sheet that it changed since it was issued')}
        </div>

        {set?.issued && (
          <>
            <h4>Issued</h4>
            <p className="small">{issueText(set.issued)}</p>
            <div className="pd-parts">{tick('keepIssued', 'Keep this record')}</div>
          </>
        )}
        <p className="small" role="status">
          {plan ? <><b>{n} sheet{n === 1 ? '' : 's'}</b>, numbered {numbersText(read.set, n)}, station {chainage(Math.max(0, plan.sheets[0].x0))} to {chainage(Math.min(profile.length, plan.sheets[n - 1].x1))}, horizontal scale 1:{plan.scaleH.toLocaleString('en-US')}.
            {read.set.number && <> Drawing number of the first: {drawingNo(read.set.number, plan.sheets[0].no, '')}.</>}</> : tooMany ? <span className="bad"><Icon name="warning" /> {manySheets(count)} Enter a longer length on each sheet, or choose a smaller horizontal scale.</span> : 'Correct the fields marked in red to see the sheets.'}
        </p>
        {tooFew && <p className="ls-warn small"><Icon name="warning" /> The total is smaller than the number of the last sheet, {lastNo(read.set, n)}.</p>}
      </div>
      <div className="info-actions imp-actions">
        {set && <button className="bad" onClick={remove}>Remove set…</button>}
        <button onClick={leave}>Cancel</button>
        <button className="primary" onClick={save}>Save</button>
      </div>
    </Modal>,
    document.body,
  );
}
