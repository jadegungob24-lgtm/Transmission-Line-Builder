import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  applyLayout, changeLayouts, cleanLayoutName, describeLayout, freeLayoutName, layoutFile, loadLayouts, makeLayout, MAX_LAYOUT_NAME, MAX_LAYOUTS, readLayoutFile, replacedTexts, SheetLayout, sizeText, TEXT_LABEL,
} from '../../core/sheetLayouts';
import { useStore } from '../../core/store';
import { downloadJson } from '../actions';
import { Icon } from '../Icons';
import { Modal } from '../Modal';
import '../lineSettings.css';
import '../projectDialogs.css';

// Saved sheet layouts: choose one for this project, or keep the present one under a name.

const short = (t: string) => { const s = t.replace(/\s+/g, ' ').trim(); return s.length > 60 ? `${s.slice(0, 57)}...` : s; };

export function Layouts({ onClose }: { onClose: () => void }) {
  const id = useId();
  const file = useRef<HTMLInputElement>(null);
  const sheet = useStore((s) => s.sheet);
  const [kept, setKept] = useState(loadLayouts);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const here = makeLayout('This project', sheet);

  /** Store a change; true when it was kept. */
  const change = (f: Parameters<typeof changeLayouts>[0], done: string) => {
    const wrong = changeLayouts(f);
    setKept(loadLayouts());
    setMsg(wrong ? { text: wrong, ok: false } : { text: done, ok: true });
    return !wrong;
  };
  const save = () => {
    const called = cleanLayoutName(name);
    if (!called) return setMsg({ text: 'Enter a name for the layout.', ok: false });
    const l = makeLayout(called, sheet);
    if (!l) return setMsg({ text: 'The layout could not be made.', ok: false });
    const same = loadLayouts().list.find((o) => o.name.toLowerCase() === called.toLowerCase());
    if (same && !confirm(`Replace the layout "${same.name}" with the one of this project?`)) return;
    if (change((k) => ({ ...k, list: [l, ...k.list.filter((o) => o.id !== same?.id)] }), `Saved "${called}".`)) setName('');
  };
  const rename = () => {
    if (!renaming) return;
    const called = cleanLayoutName(renaming.name);
    const was = kept.list.find((l) => l.id === renaming.id);
    if (!called || !was || called === was.name) return setRenaming(null);
    if (kept.list.some((l) => l.id !== was.id && l.name.toLowerCase() === called.toLowerCase())) return setMsg({ text: `There is already a layout named "${called}".`, ok: false });
    if (change((k) => ({ ...k, list: k.list.map((l) => (l.id === was.id ? { ...l, name: called } : l)) }), `Renamed to "${called}".`)) setRenaming(null);
  };
  const remove = (l: SheetLayout) => {
    if (confirm(`Delete the layout "${l.name}"? This cannot be undone. Projects that use it stay as they are.`)) change((k) => ({ ...k, list: k.list.filter((o) => o.id !== l.id) }), `Deleted "${l.name}".`);
  };
  const use = (l: SheetLayout) => {
    const now = useStore.getState().sheet;
    const texts = replacedTexts(l, now);
    if (texts.length) {
      const rows = texts.map((k) => `•  ${TEXT_LABEL[k]}: ${k === 'clientLogo' ? (l.sheet[k] ? 'another logo' : 'removed') : l.sheet[k].trim() ? `"${short(l.sheet[k])}" in place of "${short(now[k])}"` : `emptied, now "${short(now[k])}"`}`);
      if (!confirm(`Use the layout "${l.name}"?\n\nThese texts are replaced:\n${rows.join('\n')}\n\nThe drawing number, project title, names of people and revisions stay. Undo brings the present texts back.`)) return;
    }
    // the whole of it, so what the layout leaves out goes too; one step to undo
    useStore.getState().set({ sheet: applyLayout(l, now) });
    setMsg({ text: `Using "${l.name}".`, ok: true });
  };
  const bring = async (f?: File) => {
    if (!f) return;
    let text = '';
    try { text = await f.text(); } catch { return setMsg({ text: `${f.name} could not be read.`, ok: false }); }
    const l = readLayoutFile(text, f.name);
    if (typeof l === 'string') return setMsg({ text: l, ok: false });
    const called = freeLayoutName(l.name, loadLayouts().list);
    change((k) => ({ ...k, list: [{ ...l, name: called }, ...k.list] }), `Imported "${called}".`);
  };

  return createPortal(
    // Esc while renaming only ends the renaming
    <Modal label="Sheet layouts" className="line-settings pd-win" onClose={() => (renaming ? setRenaming(null) : onClose())}>
      <div className="info-head"><b>Sheet layouts</b><button className="x" onClick={onClose} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <div className="ls-body">
        <p className="muted small">
          A layout keeps the paper, the scales, what is shown on the sheets, and the company, addresses, client, logo and drawing title. It never holds the drawing number, project title, project ID, location, names of people,
          revisions or the text of the side tables. Layouts are kept in this browser only: export one to a file to move it to another browser or computer.
        </p>

        <h4>Save the present layout</h4>
        {here && <p className="small">{describeLayout(here)}</p>}
        <div className="pd-row">
          <label htmlFor={`${id}n`}>Name</label>
          <input id={`${id}n`} maxLength={MAX_LAYOUT_NAME} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
          <button className="btn" onClick={save}>Save layout</button>
        </div>

        <h4>Saved layouts</h4>
        {kept.blocked && <p className="ls-warn small">This browser does not let the app store anything, so layouts cannot be kept.</p>}
        {kept.unread.length > 0 && (
          <p className="ls-warn small">
            {kept.unread.length} saved {kept.unread.length === 1 ? 'entry' : 'entries'} could not be read and {kept.unread.length === 1 ? 'is' : 'are'} not listed.{' '}
            <button className="btn" onClick={() => { if (confirm('Remove what could not be read? This cannot be undone.')) change((k) => ({ list: k.list, unread: [] }), 'Removed.'); }}>Remove</button>
          </p>
        )}
        {kept.list.length === 0 ? <p className="muted small">None yet.</p> : (
          <ul className="pd-list">
            {kept.list.map((l) => (
              <li key={l.id}>
                <div className="pd-what">
                  {renaming?.id === l.id ? (
                    <div className="pd-row">
                      <input autoFocus aria-label={`New name of ${l.name}`} maxLength={MAX_LAYOUT_NAME} value={renaming.name} onChange={(e) => setRenaming({ id: l.id, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') rename(); }} />
                      <button className="btn" onClick={rename}>Save name</button>
                      <button className="btn" onClick={() => setRenaming(null)}>Cancel</button>
                    </div>
                  ) : <b>{l.name}</b>}
                  <span className="muted small">{l.saved ? new Date(l.saved).toLocaleDateString() : 'No date'}, {sizeText(l)}</span>
                  <p className="small">{describeLayout(l)}</p>
                </div>
                <div className="pd-acts">
                  <button className="btn" onClick={() => use(l)} aria-label={`Use the layout ${l.name}`}>Use</button>
                  <button className="btn" onClick={() => setRenaming({ id: l.id, name: l.name })} aria-label={`Rename ${l.name}`}>Rename</button>
                  <button className="btn" onClick={() => downloadJson(layoutFile(l), `${l.name} - sheet layout`)} aria-label={`Export ${l.name} to a file`}>Export</button>
                  <button className="btn bad" onClick={() => remove(l)} aria-label={`Delete ${l.name}`}>Delete…</button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="muted small">Up to {MAX_LAYOUTS} layouts. Logos take most of the space.</p>
      </div>
      <div className="info-actions imp-actions">
        <span className={`small ${msg ? (msg.ok ? 'ok' : 'bad') : ''}`} role="status">{msg?.text}</span>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { void bring(e.target.files?.[0]); e.target.value = ''; }} />
        <button onClick={() => file.current?.click()}>Import from file…</button>
        <button className="primary" onClick={onClose}>Close</button>
      </div>
    </Modal>,
    document.body,
  );
}
