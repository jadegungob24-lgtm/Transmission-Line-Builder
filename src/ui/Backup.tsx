import { useState } from 'react';
import { allBack, Report, TotalKey, TOTALS } from '../core/backup';
import { useStore } from '../core/store';
import { backupJson, backupTotals, useRestored } from './actions';
import { Icon } from './Icons';
import { setLayout } from './layout';
import { Modal } from './Modal';
import './lineSettings.css';
import './projectDialogs.css';

// What a backup will hold before it is downloaded, and what came back after one was restored.

const LABEL = Object.fromEntries(TOTALS) as Record<TotalKey, string>;
const show = (k: TotalKey, n: number | null) => (n == null ? 'Not stated' : k === 'logo' ? (n ? 'Yes' : 'No') : k === 'lineM' ? `${n.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} m` : n.toLocaleString());
/** A small difference in length must not show as two equal numbers. */
const exact = (k: TotalKey, n: number | null) => (k === 'lineM' && n != null ? `${n.toLocaleString(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 3 })} m` : show(k, n));

export function Backup() {
  const report = useRestored((s) => s.report);
  const close = () => { setLayout({ dialog: null }); useRestored.setState({ report: null }); };
  const title = report ? 'Restored backup' : 'Save backup';
  return (
    <Modal label={title} className="line-settings pd-win" onClose={close}>
      <div className="info-head"><b>{title}</b><button className="x" onClick={close} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      {report ? <Restored r={report} close={close} /> : <Save close={close} />}
    </Modal>
  );
}

function Save({ close }: { close: () => void }) {
  const [totals] = useState(backupTotals);
  const name = useStore((s) => s.projects.find((p) => p.id === s.projectId)?.name ?? 'Project');
  return (
    <>
      <div className="ls-body">
        <p className="small">One .json file with the whole project "{name}". Restore puts it back, in this browser or another.</p>
        <h4>In the file</h4>
        <dl className="ls-std">{TOTALS.map(([k, label]) => <div key={k}><dt>{label}</dt><dd>{show(k, totals[k])}</dd></div>)}</dl>
        <p className="muted small">
          Also in the file: clearances and the other design criteria with their sources and confirmations, sag constants, quantity rules, project information, the coordinate system, line lengths and insulators set by hand,
          moved labels, and what is hidden on the map.
        </p>
        <h4>Not in the file</h4>
        <ul className="pd-plain small">
          <li>Project templates. Export them in the Project templates window.</li>
          <li>The columns of the tower schedule, the arrangement of the panels and the other settings of this browser</li>
          <li>Your other projects</li>
          <li>Satellite images and the terrain model. The ground elevation read at each structure is in the file.</li>
          <li>Account data</li>
          <li>The project name. It is only the name of the file.</li>
        </ul>
      </div>
      <div className="info-actions imp-actions">
        <button className="primary" onClick={() => { backupJson(); close(); }}>Download</button>
        <button onClick={close}>Cancel</button>
      </div>
    </>
  );
}

function Restored({ r, close }: { r: Report; close: () => void }) {
  const good = allBack(r);
  const wrong = r.rows.filter((q) => q.differs);
  return (
    <>
      <div className="ls-body">
        <p className={`pd-result ${good ? 'ok' : 'bad'}`} role="status"><Icon name={good ? 'done' : 'warning'} /> <b>{good ? 'Everything came back' : 'Not everything came back'}</b></p>
        <p className="small">
          {r.file}{r.saved ? `, saved ${new Date(r.saved).toLocaleString()}` : ''}.{' '}
          {r.older ? 'This is an older backup that does not state its totals, so its lists were counted instead.' : 'The totals stated in the file were compared with what is in the project now.'}
        </p>
        {r.newer && <p className="ls-warn small">The file was made by a newer version of the app. It may hold things this version does not know.</p>}
        {!good && (
          <ul className="pd-plain small">
            {wrong.map((q) => <li key={q.key}>{LABEL[q.key]}: {exact(q.key, q.had)} in the file, {exact(q.key, q.now)} came back</li>)}
            {r.lost.map((q) => <li key={q.what}>{q.what}: {q.n} {q.n === 1 ? 'value' : 'values'} in the file could not be used</li>)}
          </ul>
        )}
        {!good && <p className="small">Undo brings back the project as it was, but not its ruler lines. Keep the file.</p>}
        {r.absent.length > 0 && <p className="ls-warn small">Not in this file, so the project kept its own: {[...(r.absent.includes('drawings') ? ['drawings'] : []), ...(r.absent.includes('rulers') ? ['ruler lines'] : [])].join(' and ')}.</p>}
        <div className="ls-scroll" role="region" aria-label="Totals of the backup" tabIndex={0}>
          <table>
            <thead><tr><th scope="col">Contents</th><th scope="col" className="r">In the file</th><th scope="col" className="r">Came back</th><th scope="col">Result</th></tr></thead>
            <tbody>
              {r.rows.map((q) => (
                <tr key={q.key}>
                  <th scope="row" className="pd-th">{LABEL[q.key]}</th>
                  <td className="r">{(q.differs ? exact : show)(q.key, q.had)}</td>
                  <td className="r">{(q.differs ? exact : show)(q.key, q.now)}</td>
                  <td>{q.differs ? <span className="bad"><Icon name="warning" /> Differs</span> : q.had == null ? <span className="muted">Not compared</span> : <span className="ok"><Icon name="check" /> Same</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="info-actions imp-actions"><button className="primary" onClick={close}>Close</button></div>
    </>
  );
}
