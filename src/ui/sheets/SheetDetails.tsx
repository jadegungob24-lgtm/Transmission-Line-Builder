import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MAX_REVISIONS, Revision, SheetInfo } from '../../core/sheetInfo';
import { useStore } from '../../core/store';
import { Modal } from '../Modal';

// The form for everything written around the drawing on the printed sheets.

type TextKey = { [K in keyof SheetInfo]: SheetInfo[K] extends string ? K : never }[keyof SheetInfo];

const TABLES: { key: TextKey; label: string; hint: string }[] = [
  { key: 'conductor', label: 'Conductor details', hint: 'Item | Phase conductor | Earth wire\nName | … | …\nDiameter (mm) | … | …' },
  { key: 'spotting', label: 'Tower spotting data', hint: 'Type | Max. angle | Wind span | Weight span\nType A | … | … | …' },
  { key: 'clearances', label: 'Clearances', hint: 'Over roads | … m\nOver open ground | … m' },
  { key: 'sag', label: 'Sag template data', hint: 'Ruling span | … m\nTension | … kN' },
];

/** Longest logo text a saved project keeps (see readSheetInfo). */
const MAX_LOGO = 400_000;

/** The picture as a small PNG, at most 400 px wide. */
async function smallLogo(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = url; });
    const canvas = document.createElement('canvas');
    for (let k = Math.min(1, 400 / img.naturalWidth, 400 / img.naturalHeight); ; k *= 0.75) {
      canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
      const png = canvas.toDataURL('image/png');
      if (png.length < MAX_LOGO) return png;
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function SheetDetails({ onClose }: { onClose: () => void }) {
  const id = useId();
  const file = useRef<HTMLInputElement>(null);
  const [start] = useState(() => useStore.getState().sheet);
  const [d, setD] = useState(start);
  const [logoError, setLogoError] = useState(false);
  const put = (p: Partial<SheetInfo>) => setD((was) => ({ ...was, ...p }));
  const putRev = (i: number, p: Partial<Revision>) => put({ revisions: d.revisions.map((r, j) => (j === i ? { ...r, ...p } : r)) });

  // Esc or a click outside is easy to do by accident
  const leave = () => { if (d === start || confirm('Close without saving the sheet details?')) onClose(); };
  const save = () => {
    useStore.getState().setSheet({ ...d, revisions: d.revisions.filter((r) => r.rev.trim() || r.text.trim() || r.date.trim()) });
    onClose();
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

      <h4>Title block</h4>
      <div className="imp-grid">
        {field('company', 'Company')}
        {field('companyAddress', 'Company address', 2)}
        {field('projectTitle', 'Project title', 2)}
        {field('projectId', 'Project ID')}
        {field('location', 'Location')}
        {field('drawingTitle', 'Drawing title', 2)}
        {field('drawingNo', 'Drawing number')}
        {field('client', 'Client')}
        {field('clientAddress', 'Client address', 2)}
        <span>Client logo</span>
        <div className="sheet-logo">
          {d.clientLogo && <img src={d.clientLogo} alt="Client logo" />}
          <input ref={file} type="file" accept="image/png,image/jpeg" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
          <button className="btn" onClick={() => file.current?.click()}>{d.clientLogo ? 'Change logo…' : 'Choose logo (PNG or JPG)…'}</button>
          {d.clientLogo && <button className="btn" onClick={() => put({ clientLogo: '' })}>Remove logo</button>}
          {logoError && <span className="bad small" role="alert">That picture could not be read. Use a PNG or JPG file.</span>}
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
              <button className="btn" aria-label={`Remove revision ${i + 1}`} title="Remove" onClick={() => put({ revisions: d.revisions.filter((_, j) => j !== i) })}>×</button>
            </div>
          ))}
        </div>
      )}
      <button className="btn" disabled={d.revisions.length >= MAX_REVISIONS} onClick={() => put({ revisions: [...d.revisions, { rev: String(d.revisions.length), text: '', date: '' }] })}>Add revision</button>
      <span className="muted small sheet-note">Oldest first, up to {MAX_REVISIONS}.</span>

      <h4>Sign-off initials</h4>
      <div className="imp-grid">
        {field('prepared', 'Prepared by')}
        {field('checked', 'Checked by')}
        {field('approved', 'Approved by')}
      </div>
      <p className="muted small">The sheet leaves space above the initials for signing by hand.</p>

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
        <button onClick={onClose}>Cancel</button>
        <button className="primary" onClick={save}>Save</button>
      </div>
    </Modal>,
    document.body,
  );
}
