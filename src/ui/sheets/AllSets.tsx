import { useMemo } from 'react';
import { createPortal } from 'react-dom';
import { issueText, numbersText, SheetSet } from '../../core/sheetSets';
import { useStore } from '../../core/store';
import { Icon } from '../Icons';
import { Modal } from '../Modal';
import { LineSheets, sheetSetFacts } from './setFacts';
import '../lineSettings.css';
import '../projectDialogs.css';

// The sheets of every line of the project, and whether what was issued still holds.

export function IssueState({ q }: { q: Pick<LineSheets, 'issued' | 'changed'> }) {
  if (!q.issued) return <span className="muted">Not issued</span>;
  return q.changed === false
    ? <span className="ok"><Icon name="check" /> Issued {issueText(q.issued)}</span>
    : <span className="bad"><Icon name="warning" /> Changed since it was issued on {issueText(q.issued)}</span>;
}

export function AllSets({ onClose }: { onClose: () => void }) {
  const sheet = useStore((s) => s.sheet);
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const crossings = useStore((s) => s.crossings);
  const zones = useStore((s) => s.zones);
  const notes = useStore((s) => s.notes);
  const ground = useStore((s) => s.ground);
  const design = useStore((s) => s.design);
  const crs = useStore((s) => s.crs);
  const explorer = useStore((s) => s.explorer);
  const facts = useMemo(() => sheetSetFacts(sheet, { structures, spans, crossings, zones, notes, ground, design, crs, explorer }), [sheet, structures, spans, crossings, zones, notes, ground, design, crs, explorer]);
  const open = (q: LineSheets) => { useStore.getState().set({ profileOf: { kind: 'span', id: q.at } }); onClose(); };
  const drop = (gone: SheetSet[]) => {
    if (!confirm(`Remove ${gone.length === 1 ? 'the sheet set' : `${gone.length} sheet sets`} without a line?`)) return;
    const left = (useStore.getState().sheet.sets ?? []).filter((s) => !gone.includes(s));
    useStore.getState().setSheet({ sets: left.length ? left : undefined });
  };
  return createPortal(
    <Modal label="All sheet sets" className="line-settings" onClose={onClose}>
      <div className="info-head"><b>All sheet sets</b><button className="x" onClick={onClose} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <div className="ls-body">
        <p className="small">{facts.lines} line{facts.lines === 1 ? '' : 's'}, {facts.sets} with a saved sheet set, {facts.issued} issued{facts.issued ? `, ${facts.outOfDate} of them changed since` : ''}.</p>
        <div className="ls-scroll" role="region" aria-label="Sheets of each line" tabIndex={0}>
          <table>
            <thead><tr><th scope="col" className="ls-name">Line</th><th scope="col">Sheet set</th><th scope="col" className="r">Sheets</th><th scope="col">Numbers</th><th scope="col">Issued</th><th scope="col"><span className="sheet-sr">Open</span></th></tr></thead>
            <tbody>
              {facts.rows.map((q) => {
                const n = q.plan?.sheets.length ?? 0;
                return (
                  <tr key={q.at}>
                    <td className="ls-name">{q.name}</td>
                    <td>{!q.set ? <span className="muted">None, whole line</span> : q.plan?.problem ? <span className="bad" title={q.plan.problem}><Icon name="warning" /> Check start and end</span> : 'Saved'}</td>
                    <td className="r">{q.plan ? n : '-'}</td>
                    <td>{q.plan ? numbersText(q.set, n) : '-'}</td>
                    <td><IssueState q={q} />{Array.isArray(q.changed) && q.plan && <span className="muted"> (sheet{q.changed.length === 1 ? '' : 's'} {q.changed.map((i) => q.plan!.sheets[i].no).join(', ')})</span>}</td>
                    <td>{q.behind ? <span className="muted">Cannot be opened: the profile shows the other span between these structures</span> : <button className="btn" aria-label={`Open the sheets of ${q.name}`} onClick={() => open(q)}>Open</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {facts.lost.length > 0 && (
          <p className="ls-warn small">
            {facts.lost.length} saved sheet set{facts.lost.length === 1 ? ' belongs' : 's belong'} to a line that is gone.{' '}
            <button className="btn" onClick={() => drop(facts.lost)}>Remove</button>
          </p>
        )}
        <p className="muted small">The ground read from the terrain model is not compared, only surveyed ground and the elevations of the structures.</p>
      </div>
      <div className="info-actions imp-actions"><button className="primary" onClick={onClose}>Close</button></div>
    </Modal>,
    document.body,
  );
}
