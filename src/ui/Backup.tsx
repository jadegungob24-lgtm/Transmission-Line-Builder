import { useEffect, useState } from 'react';
import { allBack, Report, TotalKey, TOTALS } from '../core/backup';
import { useStore } from '../core/store';
import { backupJson, backupTotals, backupWithRevisions, useRestored } from './actions';
import { Icon } from './Icons';
import { setLayout } from './layout';
import { Modal } from './Modal';
import { listRevisions, loadRevision, RevisionHead } from './revisionStore';
import './lineSettings.css';
import './projectDialogs.css';

// What a backup will hold before it is downloaded, and what came back after one was restored.

const LABEL = Object.fromEntries(TOTALS) as Record<TotalKey, string>;
const show = (k: TotalKey, n: number | null) => (n == null ? 'Not stated' : k === 'logo' ? (n ? 'Yes' : 'No') : k === 'lineM' ? `${n.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} m` : n.toLocaleString());
/** A small difference in length must not show as two equal numbers. */
const exact = (k: TotalKey, n: number | null) => (k === 'lineM' && n != null ? `${n.toLocaleString(undefined, { minimumFractionDigits: 3, maximumFractionDigits: 3 })} m` : show(k, n));

const sizeText = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1000)).toLocaleString()} KB` : `${(n / 1e6).toFixed(1)} MB`);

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
  const project = useStore((s) => s.projectId);
  const [revs, setRevs] = useState<RevisionHead[] | null>(null);
  const [wrong, setWrong] = useState('');
  const [withRevs, setWithRevs] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    listRevisions(project).then((l) => { if (live) setRevs(l); }, (e: Error) => { if (live) setWrong(e.message); });
    return () => { live = false; };
  }, [project]);
  const count = revs?.length ?? 0;
  const download = async () => {
    if (!withRevs || !revs) { backupJson(); return close(); }
    setBusy(true);
    setWrong('');
    const got = await Promise.all(revs.map((h) => loadRevision(project, h.id).catch(() => null)));
    setBusy(false);
    const bad = revs.filter((_, i) => !got[i]);
    if (bad.length && !confirm(`These revisions could not be read and will not be in the backup: ${bad.map((h) => h.name).join(', ')}.\n\nDownload it without them?`)) return;
    backupWithRevisions(got.flatMap((r) => r ?? []));
    close();
  };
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
        {count > 0 && (
          <label className="imp-check">
            <input type="checkbox" checked={withRevs} onChange={(e) => setWithRevs(e.target.checked)} />
            <span>Include revisions <span className="muted">({count}, adds {sizeText(revs!.reduce((n, h) => n + h.size, 0))} to the file). They are kept in this browser only.</span></span>
          </label>
        )}
        {wrong && <p className="ls-warn small" role="alert">Revisions can not be included. {wrong}</p>}
        <h4>Not in the file</h4>
        <ul className="pd-plain small">
          <li>Project templates. Export them in the Project templates window.</li>
          <li>The columns of the tower schedule, the arrangement of the panels and the other settings of this browser</li>
          {count > 0 && !withRevs && <li>The revisions of this project ({count})</li>}
          <li>Your other projects</li>
          <li>Satellite images and the terrain model. The ground elevation read at each structure is in the file.</li>
          <li>Account data</li>
          <li>The project name. It is only the name of the file.</li>
        </ul>
      </div>
      <div className="info-actions imp-actions">
        <button className="primary" disabled={busy} onClick={() => void download()}>{busy ? 'Reading the revisions…' : 'Download'}</button>
        <button onClick={close}>Cancel</button>
      </div>
    </>
  );
}

function Restored({ r, close }: { r: Report; close: () => void }) {
  const good = allBack(r);
  const wrong = r.rows.filter((q) => q.differs);
  const revs = r.revisions;
  const storing = !!revs && revs.now == null;
  // the project itself is back; its revisions follow
  const waiting = storing && !r.lost.length && !wrong.length;
  return (
    <>
      <div className="ls-body">
        <p className={`pd-result ${waiting ? '' : good ? 'ok' : 'bad'}`} role="status"><Icon name={waiting ? 'loading' : good ? 'done' : 'warning'} /> <b>{waiting ? 'The project came back. Storing its revisions…' : good ? 'Everything came back' : 'Not everything came back'}</b></p>
        <p className="small">
          {r.file}{r.saved ? `, saved ${new Date(r.saved).toLocaleString()}` : ''}.{' '}
          {r.older ? 'This is an older backup that does not state its totals, so its lists were counted instead.' : 'The totals stated in the file were compared with what is in the project now.'}
        </p>
        {r.newer && <p className="ls-warn small">The file was made by a newer version of the app. It may hold things this version does not know.</p>}
        {!good && !waiting && (
          <ul className="pd-plain small">
            {wrong.map((q) => <li key={q.key}>{LABEL[q.key]}: {exact(q.key, q.had)} in the file, {exact(q.key, q.now)} came back</li>)}
            {r.lost.map((q) => <li key={q.what}>{q.what}: {q.n} {q.n === 1 ? 'value' : 'values'} in the file could not be used</li>)}
            {revs?.damaged.map((q, i) => <li key={i}>Revision "{q.name}" was left out. {q.why}.</li>)}
            {revs?.error && <li>The revisions were not stored. {revs.error}</li>}
          </ul>
        )}
        {revs && !storing && !revs.error && revs.now! > 0 && (
          <p className="small">
            The revisions were added to those this project has here.
            {revs.renamed.length > 0 && ` Their names were taken, so these are named: ${revs.renamed.map(([a, b]) => `${a} is now ${b}`).join(', ')}.`}
          </p>
        )}
        {!good && !waiting && <p className="small">Undo brings back the project as it was, but not its ruler lines. Keep the file.</p>}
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
              {revs && (
                <tr>
                  <th scope="row" className="pd-th">Revisions</th>
                  <td className="r">{revs.had}</td>
                  <td className="r">{revs.now ?? '…'}</td>
                  <td>{revs.now == null ? <span className="muted">Storing…</span> : revs.now !== revs.had ? <span className="bad"><Icon name="warning" /> Differs</span> : <span className="ok"><Icon name="check" /> Same</span>}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <div className="info-actions imp-actions"><button className="primary" onClick={close}>Close</button></div>
    </>
  );
}
