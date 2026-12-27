import { useCallback, useMemo, useState } from 'react';
import { crossingsReport } from '../core/reportCrossings';
import { checksReport, Report, ReportKind, ReportOptions, REPORTS, structuresReport } from '../core/reports';
import { useTerrain } from '../core/elevations';
import { useStore } from '../core/store';
import { sampleTerrain } from '../core/terrain';
import { lineIndex } from '../network/checks';
import { say } from './actions';
import { withBusy } from './busy';
import { useCheckList } from './Checks';
import { criteriaInUse } from './criteriaDraft';
import { Icon } from './Icons';
import { setLayout } from './layout';
import { Modal } from './Modal';
import { readNum } from './readNum';
import { Paper } from './reports/Paper';
import { PrintReport } from './reports/Print';
import { saveReport } from './reports/xlsx';
import { dayOf, useSavedRevisions } from './useSavedRevisions';
import './lineSettings.css';
import './projectDialogs.css';
import './reports.css';

// The reports: chosen and shown here, then printed or saved as an Excel file. What they say is worked
// out in core/reports.ts from the results of the design checks, so nothing is shown before those are ready.

/** Rows of a long table shown on screen. */
const ON_SCREEN = 60;
const MAKE: Record<ReportKind, typeof checksReport> = { checks: checksReport, crossings: crossingsReport, structures: structuresReport };

export function Reports() {
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const design = useStore((s) => s.design);
  const crossings = useStore((s) => s.crossings);
  const zones = useStore((s) => s.zones);
  const notes = useStore((s) => s.notes);
  const crs = useStore((s) => s.crs);
  const meta = useStore((s) => s.explorer.lines);
  const rowMinM = useStore((s) => s.env.rowMinCenterM);
  const sheet = useStore((s) => s.sheet);
  const project = useStore((s) => s.projects.find((p) => p.id === s.projectId)?.name ?? '');
  const { checks, lines, pending } = useCheckList();
  // while elevations are read, the checks leave out the ones that are missing
  const reading = useTerrain((s) => s.busy);
  const [kind, setKind] = useState<ReportKind>('checks');
  const [lineSet, setLine] = useState('');
  const [revision, setRevision] = useState(() => { const last = sheet.revisions[sheet.revisions.length - 1]; return last ? [last.rev, last.text, last.date].filter(Boolean).join(', ') : ''; });
  const saved = useSavedRevisions();
  const [passes, setPasses] = useState(false);
  const [steps, setSteps] = useState(true);
  /** What is being printed: a copy, so changes made meanwhile do not mix into it. */
  const [job, setJob] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [limitOpen, setLimitOpen] = useState(false);
  const line = lines.some((l) => l.key === lineSet) ? lineSet : '';
  const empty = !Object.keys(structures).length;
  const wait = pending || reading;

  const criteria = useMemo(() => {
    const own = line ? lineIndex({ structures, spans, meta }).lines.find((l) => l.key === line)?.spans.map((id) => spans[id]) : Object.values(spans);
    return criteriaInUse(design, [...new Set((own ?? []).map((s) => s.voltage))]);
  }, [structures, spans, meta, design, line]);
  const make = useCallback((): Report => {
    const o: ReportOptions = { line, revision, made: new Date(), criteria, passes, steps };
    return MAKE[kind]({ structures, spans, design, crossings, zones, notes, crs, meta, rowMinM, checks, sheet, project, ground: (lng, lat) => sampleTerrain({ lng, lat }) }, o);
  }, [kind, line, revision, criteria, passes, steps, structures, spans, design, crossings, zones, notes, crs, meta, rowMinM, checks, sheet, project]);
  const report = useMemo(() => (wait || empty ? null : make()), [wait, empty, make]);

  const close = () => { if (!limitOpen || confirm('Close without saving the height limit?')) setLayout({ dialog: null }); };
  const pick = (k: ReportKind) => {
    // the limit is typed in the window of one report only
    if (limitOpen && !confirm('Leave without saving the height limit?')) return;
    setLimitOpen(false);
    setKind(k);
  };
  const done = useCallback(() => setJob(null), []);
  const excel = async () => {
    setBusy(true);
    try { await withBusy('Making the Excel file', () => saveReport(make()), checks.length > 500); } catch { say('Export failed. Please try again.', false); }
    setBusy(false);
  };
  const off = !report || !!job || busy;

  return (
    <Modal label="Reports" className="line-settings pd-win rep-win" onClose={close}>
      <div className="info-head"><b>Reports</b><button className="x" onClick={close} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <div className="ls-body">
        <div className="rep-bar">
          <label><span className="muted">Report</span>
            <select value={kind} onChange={(e) => pick(e.target.value as ReportKind)}>
              {(Object.keys(REPORTS) as ReportKind[]).map((k) => <option key={k} value={k}>{REPORTS[k].title}</option>)}
            </select>
          </label>
          <label><span className="muted">Line</span>
            <select value={line} onChange={(e) => setLine(e.target.value)}>
              <option value="">All lines</option>
              {lines.map((l) => <option key={l.key} value={l.key}>{l.name}</option>)}
            </select>
          </label>
          <label><span className="muted">Revision</span><input maxLength={120} value={revision} placeholder="Not entered" list="rep-revs" title="Choose a saved revision, or type your own" onChange={(e) => setRevision(e.target.value)} /></label>
          <datalist id="rep-revs">{saved.map((r) => <option key={r.id} value={[r.name, r.note, dayOf(r.date)].filter(Boolean).join(', ').slice(0, 120)} />)}</datalist>
          {kind === 'checks' && (
            <>
              <label className="rep-check"><input type="checkbox" checked={passes} onChange={(e) => setPasses(e.target.checked)} /> List passed checks</label>
              <label className="rep-check"><input type="checkbox" checked={steps} onChange={(e) => setSteps(e.target.checked)} /> Show how each result was worked out</label>
            </>
          )}
        </div>
        <p className="muted small">{REPORTS[kind].about}. A4 {REPORTS[kind].landscape ? 'landscape' : 'portrait'}.</p>
        {kind === 'structures' && <HeightLimit onOpen={setLimitOpen} />}
        {empty ? <p>There is nothing to report yet. Place structures first.</p>
          : wait ? <p className="rep-wait" role="status"><Icon name="loading" /> {reading ? 'The ground elevations are being read.' : 'The design checks are still being worked out.'} The report shows here when they are ready.</p>
            : report && <div className="rep-screen" role="region" aria-label="Preview" tabIndex={0}><Paper report={report} max={ON_SCREEN} /></div>}
      </div>
      <div className="info-actions imp-actions">
        <button className="primary" disabled={off} onClick={() => setJob(make())} title="In the print window, choose a printer or Save as PDF">{job ? 'Preparing pages…' : 'Print or save as PDF'}</button>
        <button disabled={off} onClick={excel}>{busy ? 'Making the file…' : 'Excel'}</button>
        <button onClick={close}>Close</button>
      </div>
      {job && <PrintReport report={job} onDone={done} />}
    </Modal>
  );
}

/** The height above ground over which structures are pointed out, and where it comes from. */
function HeightLimit({ onOpen }: { onOpen: (open: boolean) => void }) {
  const rule = useStore((s) => s.design.heightRule);
  const [m, setM] = useState(String(rule?.m ?? ''));
  const [source, setSource] = useState(rule?.source ?? '');
  const v = readNum(m, 1, 1000);
  const error = v === null ? 'Enter 1 to 1000 m, or leave it empty.' : v === undefined && source.trim() ? 'Enter the limit too, or clear the source.' : '';
  const differs = (a: string, b: string) => a.trim() !== String(rule?.m ?? '') || b.trim() !== (rule?.source ?? '');
  const changed = differs(m, source);
  const typed = (a: string, b: string) => { setM(a); setSource(b); onOpen(differs(a, b)); };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (error || !changed) return;
    const s = useStore.getState();
    const { heightRule: _was, ...rest } = s.design;
    s.setDesign(v == null ? rest : { ...rest, heightRule: { m: v, ...(source.trim() ? { source: source.trim() } : {}) } });
    // as it was saved, so it does not count as changed
    setM(String(v ?? ''));
    setSource(source.trim());
    onOpen(false);
  };
  return (
    <form className="rep-bar" onSubmit={save} noValidate>
      <label><span className="muted">Height limit above ground (m)</span><input inputMode="decimal" maxLength={12} value={m} placeholder="Not entered" aria-invalid={v === null} onChange={(e) => typed(e.target.value, source)} /></label>
      <label><span className="muted">Source of the limit</span><input maxLength={120} value={source} placeholder="Not entered" onChange={(e) => typed(m, e.target.value)} /></label>
      <button className="btn" disabled={!!error || !changed}>Save limit</button>
      <span className="small" role="status">{error ? <span className="bad">{error}</span> : changed && <span className="muted">Not saved yet. The report uses the saved limit.</span>}</span>
    </form>
  );
}
