import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Content, CONTENT_LABEL, CONTENTS, MAX_REVISIONS, Revision, SheetInfo } from '../../core/sheetInfo';
import { useStore } from '../../core/store';
import { setLayout } from '../layout';
import { Modal } from '../Modal';
import { dayOf, useSavedRevisions } from '../useSavedRevisions';
import { LOGO_ERROR, LOGO_TYPES, smallLogo } from './logo';
import { Icon } from '../Icons';

// The form for everything written around the drawing on the printed sheets.

type TextKey = { [K in keyof SheetInfo]-?: SheetInfo[K] extends string ? K : never }[keyof SheetInfo];

const TABLES: { key: TextKey; label: string; hint: string }[] = [
  { key: 'conductor', label: 'Conductor details', hint: 'Item | Phase conductor | Earth wire\nName | … | …\nDiameter (mm) | … | …' },
  { key: 'spotting', label: 'Tower spotting data', hint: 'Type | Max. angle | Wind span | Weight span\nType A | … | … | …' },
  { key: 'clearances', label: 'Clearances', hint: 'Over roads | … m\nOver open ground | … m' },
  { key: 'sag', label: 'Sag template data', hint: 'Ruling span | … m\nTension | … kN' },
];

/** Typed in the Project information; shown here as they will be printed. */
const FROM_INFO: { key: TextKey; label: string }[] = [
  { key: 'projectTitle', label: 'Project title' }, { key: 'projectId', label: 'Project ID' }, { key: 'location', label: 'Location' }, { key: 'drawingTitle', label: 'Drawing title' },
  { key: 'drawingNo', label: 'Drawing number' }, { key: 'client', label: 'Client' }, { key: 'clientAddress', label: 'Client address' },
];

export function SheetDetails({ onClose }: { onClose: () => void }) {
  const id = useId();
  const file = useRef<HTMLInputElement>(null);
  const [start] = useState(() => useStore.getState().sheet);
  const [d, setD] = useState(start);
  const [logoError, setLogoError] = useState(false);
  const saved = useSavedRevisions();
  /** A revision saved in Design, Revisions, as a row of the title block. */
  const addSaved = (rid: string) => {
    const r = saved.find((q) => q.id === rid);
    if (!r) return;
    const short = r.name.trim().length <= 6;
    put({ revisions: [...d.revisions, { rev: short ? r.name.trim() : String(d.revisions.length), text: (short ? r.note ?? '' : r.name).trim().slice(0, 60), date: dayOf(r.date) }] });
  };
  const put = (p: Partial<SheetInfo>) => setD((was) => ({ ...was, ...p }));
  const putRev = (i: number, p: Partial<Revision>) => put({ revisions: d.revisions.map((r, j) => (j === i ? { ...r, ...p } : r)) });

  // Esc or a click outside is easy to do by accident
  const leave = () => { if (d === start || confirm('Close without saving the sheet details?')) onClose(); };
  const save = () => {
    useStore.getState().setSheet({ ...d, revisions: d.revisions.filter((r) => r.rev.trim() || r.text.trim() || r.date.trim()) });
    onClose();
  };
  /** The same title and client values are in the project information. */
  const toInfo = () => {
    if (d !== start && !confirm('Close without saving the sheet details?')) return;
    onClose();
    setLayout({ dialog: 'record' });
  };
  const show = (c: Content, on: boolean) => {
    const hide = CONTENTS.filter((q) => (q === c ? !on : d.hide?.includes(q)));
    put({ hide: hide.length ? hide : undefined });
  };
  const pick = async (f?: File) => {
    if (!f) return;
    try {
      const clientLogo = await smallLogo(f);
      put({ clientLogo });
      setLogoError(false);
    } catch {
      setLogoError(true);
    }
  };

  const field = (key: TextKey, label: string, lines = 1) => (
    <>
      <label htmlFor={id + key}>{label}</label>
      {lines > 1
        ? <textarea id={id + key} rows={lines} maxLength={400} value={d[key]} onChange={(e) => put({ [key]: e.target.value })} />
        : <input id={id + key} maxLength={200} value={d[key]} onChange={(e) => put({ [key]: e.target.value })} />}
    </>
  );

  // on the page itself: inside the dock it would open under the title bar
  return createPortal(
    <Modal label="Sheet details" className="sheet-dlg" onClose={leave}>
      <h3>Sheet details</h3>
      <p className="muted small">Printed on every sheet and saved with the project. Anything left empty stays blank on the sheet.</p>

      <fieldset className="sheet-shown">
        <legend>Shown on the sheets</legend>
        {CONTENTS.map((c) => <label key={c}><input type="checkbox" checked={!d.hide?.includes(c)} onChange={(e) => show(c, e.target.checked)} /><span>{CONTENT_LABEL[c]}</span></label>)}
      </fieldset>

      <h4>Title block</h4>
      <dl className="sheet-info">
        {FROM_INFO.map(({ key, label }) => <div key={key}><dt>{label}</dt><dd>{d[key].trim() || <span className="muted">Empty</span>}</dd></div>)}
      </dl>
      <p className="small"><button className="btn" onClick={toInfo}>Change in Project information…</button></p>
      <div className="imp-grid">
        {field('company', 'Company')}
        {field('companyAddress', 'Company address', 2)}
        <span>Client logo</span>
        <div className="sheet-logo">
          {d.clientLogo && <img src={d.clientLogo} alt="Client logo" />}
          <input ref={file} type="file" accept={LOGO_TYPES} hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
          <button className="btn" onClick={() => file.current?.click()}>{d.clientLogo ? 'Change logo…' : 'Choose logo (PNG or JPG)…'}</button>
          {d.clientLogo && <button className="btn" onClick={() => put({ clientLogo: '' })}>Remove logo</button>}
          {logoError && <span className="bad small" role="alert">{LOGO_ERROR}</span>}
        </div>
      </div>

      <h4>Revisions</h4>
      {d.revisions.length > 0 && (
        <div className="sheet-revs">
          <span className="muted small">Rev.</span><span className="muted small">Description</span><span className="muted small">Date</span><span />
          {d.revisions.map((r, i) => (
            <div key={i} className="sheet-rev">
              <input aria-label={`Revision ${i + 1} number`} maxLength={6} value={r.rev} onChange={(e) => putRev(i, { rev: e.target.value })} />
              <input aria-label={`Revision ${i + 1} description`} maxLength={60} placeholder="Issued for review" value={r.text} onChange={(e) => putRev(i, { text: e.target.value })} />
              <input aria-label={`Revision ${i + 1} date`} maxLength={20} placeholder="YYYY-MM-DD" value={r.date} onChange={(e) => putRev(i, { date: e.target.value })} />
              <button className="btn" aria-label={`Remove revision ${i + 1}`} title="Remove" onClick={() => put({ revisions: d.revisions.filter((_, j) => j !== i) })}><Icon name="close" /></button>
            </div>
          ))}
        </div>
      )}
      <button className="btn" disabled={d.revisions.length >= MAX_REVISIONS} onClick={() => put({ revisions: [...d.revisions, { rev: String(d.revisions.length), text: '', date: '' }] })}>Add revision</button>
      {saved.length > 0 && (
        <select className="sheet-saved" aria-label="Add a saved revision" value="" disabled={d.revisions.length >= MAX_REVISIONS} onChange={(e) => addSaved(e.target.value)}>
          <option value="">Add a saved revision…</option>
          {saved.map((r) => <option key={r.id} value={r.id}>{r.name}, {dayOf(r.date)}</option>)}
        </select>
      )}
      <span className="muted small sheet-note">Oldest first, up to {MAX_REVISIONS}.</span>

      <h4>Sign-off initials</h4>
      <div className="imp-grid">
        {field('prepared', 'Prepared by')}
        {field('checked', 'Checked by')}
        {field('approved', 'Approved by')}
      </div>
      <p className="muted small">On the sheet there is space beside the initials for signing by hand.</p>

      <h4>Side tables</h4>
      <p className="muted small">
        One row per line, columns separated by |. Rows pasted from Excel work too. The first row of the tower spotting data is its heading.
        An empty table is left out, except clearances and tower spotting data, which then list the values set in this project.
      </p>
      {TABLES.map((t) => (
        <div key={t.key} className="sheet-table">
          <label htmlFor={id + t.key}>{t.label}</label>
          <textarea id={id + t.key} rows={4} wrap="off" maxLength={4000} placeholder={t.hint} value={d[t.key]} onChange={(e) => put({ [t.key]: e.target.value })} />
        </div>
      ))}

      <div className="info-actions imp-actions sheet-save">
        <button onClick={leave}>Cancel</button>
        <button className="primary" onClick={save}>Save</button>
      </div>
    </Modal>,
    document.body,
  );
}
