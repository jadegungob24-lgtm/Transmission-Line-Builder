import { useId, useState } from 'react';
import { ProjectRecord as Info, RECORD_KEYS } from '../core/criteria';
import { CRS_LIST, CrsId } from '../core/crs';
import type { SheetInfo } from '../core/sheetInfo';
import { useStore } from '../core/store';
import type { Start } from '../core/templates';
import { Icon } from './Icons';
import { setLayout } from './layout';
import { Modal } from './Modal';
import { putProject } from './projectData';
import './lineSettings.css';
import './projectDialogs.css';

// What the project is, in one form. The client, titles, location and numbers are the values of the
// sheet details themselves, so the title block follows; the rest is kept with the design.

const SHEET = ['client', 'clientAddress', 'projectTitle', 'projectId', 'location', 'drawingTitle', 'drawingNo'] as const;
type SheetKey = (typeof SHEET)[number];
type RecordKey = keyof Info;
interface Draft { name: string; crs: CrsId; sheet: Pick<SheetInfo, SheetKey>; record: Record<RecordKey, string> }
const STAGES = ['Feasibility', 'Preliminary', 'Detailed design', 'For construction', 'As built'];

const now = (): Draft => {
  const s = useStore.getState();
  return {
    name: s.projects.find((p) => p.id === s.projectId)?.name ?? '', crs: s.crs,
    sheet: Object.fromEntries(SHEET.map((k) => [k, s.sheet[k]])) as Draft['sheet'],
    record: Object.fromEntries(RECORD_KEYS.map((k) => [k, s.design.record?.[k] ?? ''])) as Draft['record'],
  };
};

export function ProjectRecord() {
  const id = useId();
  const [projectId] = useState(() => useStore.getState().projectId);
  const [first] = useState(now);
  const [d, setD] = useState(first);
  const [tried, setTried] = useState(false);
  const changed = JSON.stringify(d) !== JSON.stringify(first);
  const close = () => setLayout({ dialog: null });
  const leave = () => { if (!changed || confirm('Close without saving the project information?')) close(); };
  const noName = !d.name.trim();

  const save = () => {
    if (noName) { setTried(true); document.getElementById(`${id}name`)?.focus(); return; }
    const s = useStore.getState();
    // another project was opened behind the window: these are not its values
    if (s.projectId !== projectId) { alert('Another project was opened in the meantime, so nothing was saved.'); close(); return; }
    // only what was changed here, together in one step
    const p: Start = {};
    const sheet = Object.fromEntries(SHEET.filter((k) => d.sheet[k] !== first.sheet[k]).map((k) => [k, d.sheet[k].trim()]));
    if (Object.keys(sheet).length) p.sheet = { ...s.sheet, ...sheet };
    if (RECORD_KEYS.some((k) => d.record[k] !== first.record[k])) {
      const { record: _was, ...rest } = s.design;
      const record = Object.fromEntries(RECORD_KEYS.map((k) => [k, d.record[k].trim()]).filter(([, v]) => v)) as Info;
      p.design = Object.keys(record).length ? { ...rest, record } : rest;
    }
    if (d.crs !== first.crs) p.crs = d.crs;
    putProject(p);
    if (d.name.trim() !== first.name) s.renameProject(projectId, d.name);
    close();
  };

  const sheet = (k: SheetKey, label: string, lines = 1) => (
    <>
      <label htmlFor={id + k}>{label}</label>
      {lines > 1
        ? <textarea id={id + k} rows={lines} maxLength={400} value={d.sheet[k]} onChange={(e) => setD({ ...d, sheet: { ...d.sheet, [k]: e.target.value } })} />
        : <input id={id + k} maxLength={200} value={d.sheet[k]} onChange={(e) => setD({ ...d, sheet: { ...d.sheet, [k]: e.target.value } })} />}
    </>
  );
  const info = (k: RecordKey, label: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <>
      <label htmlFor={id + k}>{label}</label>
      <input id={id + k} maxLength={120} {...more} value={d.record[k]} onChange={(e) => setD({ ...d, record: { ...d.record, [k]: e.target.value } })} />
    </>
  );

  return (
    <Modal label="Project information" className="line-settings pd-win" onClose={leave}>
      <div className="info-head"><b>Project information</b><button className="x" onClick={leave} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <div className="ls-body">
        <h4>Project</h4>
        <div className="imp-grid pd-grid">
          <label htmlFor={`${id}name`}>Project name</label>
          <div>
            <input id={`${id}name`} maxLength={200} value={d.name} aria-invalid={tried && noName} aria-describedby={`${id}nameNote`} onChange={(e) => setD({ ...d, name: e.target.value })} />
            <p id={`${id}nameNote`} className={`small ${tried && noName ? 'bad' : 'muted'}`}>{tried && noName ? 'Enter a project name' : 'In the project list and in file names. Renaming is not a step to undo.'}</p>
          </div>
          {info('line', 'Line name')}
          {info('stage', 'Stage', { list: `${id}stages` })}
          <datalist id={`${id}stages`}>{STAGES.map((q) => <option key={q} value={q} />)}</datalist>
        </div>

        <h4>Title block</h4>
        <p className="muted small">Printed on the plan and profile sheets and the reports. The company, logo, revisions and initials are in the sheet details.</p>
        <div className="imp-grid pd-grid">
          {sheet('client', 'Client')}
          {sheet('clientAddress', 'Client address', 2)}
          {sheet('projectTitle', 'Project title', 2)}
          {sheet('projectId', 'Project ID')}
          {sheet('location', 'Location')}
          {sheet('drawingTitle', 'Drawing title', 2)}
          {sheet('drawingNo', 'Drawing number')}
        </div>

        <h4>Survey and coordinates</h4>
        <div className="imp-grid pd-grid">
          <label htmlFor={`${id}crs`}>Coordinate system</label>
          <div>
            <select id={`${id}crs`} value={d.crs} onChange={(e) => setD({ ...d, crs: e.target.value as CrsId })}>
              {[...new Set(CRS_LIST.map((c) => c.group))].map((g) => (
                <optgroup key={g} label={g}>{CRS_LIST.filter((c) => c.group === g).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
              ))}
            </select>
            {d.crs !== first.crs && <p className="ls-warn small" role="status">Eastings, northings and the lengths and angles worked out from them will be shown in the new system. Nothing moves on the map.</p>}
          </div>
          {info('levels', 'Vertical datum of the levels')}
          {info('surveyDate', 'Survey date', { placeholder: 'YYYY-MM-DD' })}
          {info('surveyBy', 'Survey by')}
        </div>

        <h4><label htmlFor={`${id}notes`}>Design notes</label></h4>
        <textarea id={`${id}notes`} className="pd-notes" rows={6} maxLength={4000} value={d.record.notes} onChange={(e) => setD({ ...d, record: { ...d.record, notes: e.target.value } })} />
      </div>
      <div className="info-actions imp-actions">
        <button className="primary" onClick={save}>Save</button>
        <button onClick={leave}>Cancel</button>
      </div>
    </Modal>
  );
}
