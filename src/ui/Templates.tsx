import { useId, useMemo, useRef, useState } from 'react';
import { WIRE_KEYS } from '../core/lineDesign';
import { useStore } from '../core/store';
import {
  applyTemplate, changeTemplates, cleanName, describePart, freeName, loadTemplates, makeTemplate, MAX_TEMPLATE_NAME, MAX_TEMPLATES, Part, PART_LABEL, PARTS, readTemplateFile, Template, templateFile,
} from '../core/templates';
import { downloadJson } from './actions';
import { Icon } from './Icons';
import { setLayout } from './layout';
import { Modal } from './Modal';
import { putColumns, putProject, templateSource } from './projectData';
import { useView } from './schedule/view';
import './lineSettings.css';
import './projectDialogs.css';

// The design basis of a project, kept to start or fill other projects with. Templates are stored
// in this browser; a file takes one to another browser or computer.

const dateOf = (iso: string) => (iso ? new Date(iso).toLocaleDateString() : 'No date');
const bullet = (l: string[]) => l.map((q) => `•  ${q}`).join('\n');

export function Templates() {
  const id = useId();
  const file = useRef<HTMLInputElement>(null);
  const design = useStore((s) => s.design);
  const sheet = useStore((s) => s.sheet);
  const crs = useStore((s) => s.crs);
  const project = useStore((s) => s.projects.find((p) => p.id === s.projectId)?.name ?? 'Project');
  const view = useView();
  const [kept, setKept] = useState(loadTemplates);
  const [name, setName] = useState('');
  const [off, setOff] = useState<Part[]>([]);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  /** The present project as a template would hold it, to say what each tick stands for. */
  const here = useMemo(() => makeTemplate('This project', PARTS, templateSource()), [design, sheet, crs, view]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => setLayout({ dialog: null });
  /** Store a change; true when it was kept. */
  const change = (f: Parameters<typeof changeTemplates>[0], done: string) => {
    const wrong = changeTemplates(f);
    setKept(loadTemplates());
    setMsg(wrong ? { text: wrong, ok: false } : { text: done, ok: true });
    return !wrong;
  };

  const parts = PARTS.filter((p) => !off.includes(p));
  const save = () => {
    const called = cleanName(name);
    if (!called) return setMsg({ text: 'Enter a name for the template.', ok: false });
    if (!parts.length) return setMsg({ text: 'Tick at least one part to keep.', ok: false });
    const t = makeTemplate(called, parts, templateSource());
    if (!t) return setMsg({ text: 'The template could not be made.', ok: false });
    const same = loadTemplates().list.find((o) => o.name.toLowerCase() === called.toLowerCase());
    if (same && !confirm(`Replace the template "${same.name}" with the values of this project?`)) return;
    if (change((k) => ({ ...k, list: [t, ...k.list.filter((o) => o.id !== same?.id)] }), `Saved "${called}".`)) setName('');
  };
  const rename = () => {
    if (!renaming) return;
    const called = cleanName(renaming.name);
    const was = kept.list.find((t) => t.id === renaming.id);
    if (!called || !was || called === was.name) return setRenaming(null);
    if (kept.list.some((t) => t.id !== was.id && t.name.toLowerCase() === called.toLowerCase())) return setMsg({ text: `There is already a template named "${called}".`, ok: false });
    if (change((k) => ({ ...k, list: k.list.map((t) => (t.id === was.id ? { ...t, name: called } : t)) }), `Renamed to "${called}".`)) setRenaming(null);
  };
  const remove = (t: Template) => {
    if (confirm(`Delete the template "${t.name}"? This cannot be undone. Projects made from it stay as they are.`)) change((k) => ({ ...k, list: k.list.filter((o) => o.id !== t.id) }), `Deleted "${t.name}".`);
  };
  const apply = (t: Template) => {
    const s = useStore.getState();
    const own = t.parts.includes('wires') ? Object.values(s.spans).filter((q) => WIRE_KEYS.some((k) => q[k] != null)).length : 0;
    const data = t.parts.some((p) => p !== 'columns');
    const ask = [
      `Apply "${t.name}" to the project "${project}"?`,
      `These are replaced:\n${bullet(t.parts.map((p) => `${PART_LABEL[p]}: ${describePart(t, p)}`))}`,
      ...(data ? ['Structures, coordinates, survey, crossings and notes stay. Values from the template count as assumed until you confirm them.'] : []),
      ...(own ? [`${own} span${own === 1 ? ' has' : 's have'} sag constants of ${own === 1 ? 'its' : 'their'} own and ${own === 1 ? 'keeps' : 'keep'} them.`] : []),
      ...(t.columns ? [`The schedule columns change in this browser, for every project.${data ? ' Undo brings back the rest, but not the columns.' : ''}`] : data ? ['Undo brings the present values back.'] : []),
    ];
    if (!confirm(ask.join('\n\n'))) return;
    putProject(applyTemplate(t, s));
    if (t.columns) putColumns(t.columns);
    setMsg({ text: `Applied "${t.name}" to this project.`, ok: true });
  };
  const bring = async (f?: File) => {
    if (!f) return;
    let text = '';
    try { text = await f.text(); } catch { return setMsg({ text: `${f.name} could not be read.`, ok: false }); }
    const t = readTemplateFile(text, f.name);
    if (typeof t === 'string') return setMsg({ text: t, ok: false });
    const called = freeName(t.name, loadTemplates().list);
    change((k) => ({ ...k, list: [{ ...t, name: called }, ...k.list] }), `Imported "${called}".`);
  };

  return (
    // Esc while renaming only ends the renaming
    <Modal label="Project templates" className="line-settings pd-win" onClose={() => (renaming ? setRenaming(null) : close())}>
      <div className="info-head"><b>Project templates</b><button className="x" onClick={close} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <div className="ls-body">
        <p className="muted small">
          A template keeps the design basis of a project to start other projects with. It holds no structures, coordinates, survey, crossings, notes or project information.
          Templates are kept in this browser only: export one to a file to move it to another browser or computer.
        </p>

        <h4>Save this project as a template</h4>
        <div className="pd-row">
          <label htmlFor={`${id}n`}>Name</label>
          <input id={`${id}n`} maxLength={MAX_TEMPLATE_NAME} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
        </div>
        <fieldset className="pd-parts">
          <legend>Contents</legend>
          {PARTS.map((p) => (
            <label key={p}>
              <input type="checkbox" checked={!off.includes(p)} onChange={(e) => setOff(e.target.checked ? off.filter((q) => q !== p) : [...off, p])} />
              <span>{PART_LABEL[p]} <span className="muted">{here && describePart(here, p)}</span></span>
            </label>
          ))}
        </fieldset>
        <p className="muted small">
          Who confirmed a value or checked a wire is not kept, so in a project made from the template every value starts as assumed and every wire as not checked.
          Sources and side tables are kept as typed: check that they name no person or project.
        </p>
        <button className="btn" onClick={save}>Save as template</button>

        <h4>Saved templates</h4>
        {kept.blocked && <p className="ls-warn small">This browser does not let the app store anything, so templates cannot be kept.</p>}
        {kept.unread.length > 0 && (
          <p className="ls-warn small">
            {kept.unread.length} saved {kept.unread.length === 1 ? 'entry' : 'entries'} could not be read and {kept.unread.length === 1 ? 'is' : 'are'} not listed.{' '}
            <button className="btn" onClick={() => { if (confirm('Remove what could not be read? This cannot be undone.')) change((k) => ({ list: k.list, unread: [] }), 'Removed.'); }}>Remove</button>
          </p>
        )}
        {kept.list.length === 0 ? <p className="muted small">None yet.</p> : (
          <ul className="pd-list">
            {kept.list.map((t) => (
              <li key={t.id}>
                <div className="pd-what">
                  {renaming?.id === t.id ? (
                    <div className="pd-row">
                      <input autoFocus aria-label={`New name of ${t.name}`} maxLength={MAX_TEMPLATE_NAME} value={renaming.name} onChange={(e) => setRenaming({ id: t.id, name: e.target.value })}
                        onKeyDown={(e) => { if (e.key === 'Enter') rename(); }} />
                      <button className="btn" onClick={rename}>Save name</button>
                      <button className="btn" onClick={() => setRenaming(null)}>Cancel</button>
                    </div>
                  ) : <b>{t.name}</b>}
                  <span className="muted small">{dateOf(t.saved)}</span>
                  <ul className="small">{t.parts.map((p) => <li key={p}>{PART_LABEL[p]}: <span className="muted">{describePart(t, p)}</span></li>)}</ul>
                </div>
                <div className="pd-acts">
                  <button className="btn" onClick={() => apply(t)} aria-label={`Apply ${t.name} to this project`}>Apply to this project…</button>
                  <button className="btn" onClick={() => setRenaming({ id: t.id, name: t.name })} aria-label={`Rename ${t.name}`}>Rename</button>
                  <button className="btn" onClick={() => downloadJson(templateFile(t), `${t.name} - template`)} aria-label={`Export ${t.name} to a file`}>Export</button>
                  <button className="btn bad" onClick={() => remove(t)} aria-label={`Delete ${t.name}`}>Delete…</button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="muted small">Up to {MAX_TEMPLATES} templates. To start a new project from one, choose it under New project in the project menu.</p>
      </div>
      <div className="info-actions imp-actions">
        <span className={`small ${msg ? (msg.ok ? 'ok' : 'bad') : ''}`} role="status">{msg?.text}</span>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { void bring(e.target.files?.[0]); e.target.value = ''; }} />
        <button onClick={() => file.current?.click()}>Import from file…</button>
        <button className="primary" onClick={close}>Close</button>
      </div>
    </Modal>
  );
}
