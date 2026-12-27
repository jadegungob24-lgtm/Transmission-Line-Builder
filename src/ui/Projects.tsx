import { useEffect, useRef, useState } from 'react';
import { addProjects, deleteProject, openOnline, useCloud } from '../core/cloud';
import { useStore } from '../core/store';
import { loadTemplates, startFrom, Template } from '../core/templates';
import { flyHome } from '../map/navigation';
import { runtime } from '../map/runtime';
import { clearMap } from './actions';
import { Icon } from './Icons';
import { putColumns } from './projectData';
import './projectDialogs.css';

// Project switcher in the top bar: each project is its own network (and its own
// tower schedule), saved separately in this browser.

export function ProjectMenu() {
  const projects = useStore((s) => s.projects);
  const projectId = useStore((s) => s.projectId);
  const count = useStore((s) => Object.keys(s.structures).length);
  const { user, online, linked } = useCloud();
  /** In the account, but not on this device yet. */
  const away = user ? online.filter((o) => !projects.some((p) => p.id === o.id)) : [];
  const current = projects.find((p) => p.id === projectId);
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState<string | null>(null);
  /** Templates to start a new project from, and the chosen one ('' = an empty project). */
  const [templates, setTemplates] = useState<Template[]>([]);
  const [from, setFrom] = useState('');
  const template = templates.find((t) => t.id === from);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || (e.target as HTMLElement).tagName === 'INPUT') return;
      e.stopImmediatePropagation();
      close();
    };
    window.addEventListener('keydown', esc, true);
    const off = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) close();
    };
    window.addEventListener('mousedown', off);
    return () => { window.removeEventListener('mousedown', off); window.removeEventListener('keydown', esc, true); };
  }, [open]);

  const close = () => {
    setOpen(false);
    setCreating(null);
    setRenaming(null);
  };
  const goHome = () => window.setTimeout(() => runtime.map && flyHome(runtime.map), 50);

  const startNew = () => {
    setTemplates(loadTemplates().list);
    setFrom('');
    setCreating('');
  };
  const create = () => {
    if (creating == null) return;
    useStore.getState().newProject(creating || `Project ${projects.length + 1}`, template && startFrom(template));
    if (template?.columns) putColumns(template.columns);
    addProjects([useStore.getState().projectId]);
    close();
  };
  const openP = async (id: string) => {
    close();
    if (await openOnline(id)) goHome();
  };
  const remove = (id: string, name: string) => {
    const everywhere = user && (linked[id] || online.some((o) => o.id === id));
    if (!confirm(`Delete the project "${name}" and everything in it, with its revisions${everywhere ? ', here and in your account' : ''}? This cannot be undone.`)) return;
    const wasCurrent = id === useStore.getState().projectId;
    deleteProject(id);
    if (wasCurrent) goHome();
  };
  const saveRename = () => {
    if (renaming) useStore.getState().renameProject(renaming.id, renaming.name);
    setRenaming(null);
  };

  return (
    <div className="proj" ref={box}>
      <button className="proj-btn" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))} title="Projects">
        <b>{current?.name ?? 'Untitled'}</b>
        <Icon name="chevron" turn="down" />
      </button>
      {open && (
        <div className="proj-menu panel">
          {creating == null ? (
            <button className="primary proj-new" onClick={startNew}>New project</button>
          ) : (
            <>
            <div className="proj-create">
              <input
                autoFocus placeholder={`Project ${projects.length + 1}`} value={creating}
                onChange={(e) => setCreating(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') create(); if (e.key === 'Escape') setCreating(null); }}
              />
              <button className="primary" onClick={create}>Create</button>
            </div>
            <label className="proj-from">Start from
              <select value={from} onChange={(e) => setFrom(e.target.value)}>
                <option value="">Empty project</option>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
            {template && <p className="muted small">Its values start as assumed.{template.columns ? ' It also sets the columns of the tower schedule, in this browser and for every project.' : ''}</p>}
            </>
          )}
          <p className="muted small">A new project starts with an empty map. Your current project is saved automatically.</p>
          <div className="proj-list">
            {projects.map((p) => (
              <div key={p.id} className={`proj-item ${p.id === projectId ? 'on' : ''}`}>
                {renaming?.id === p.id ? (
                  <input
                    autoFocus value={renaming.name}
                    onChange={(e) => setRenaming({ id: p.id, name: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Enter') saveRename(); if (e.key === 'Escape') setRenaming(null); }}
                    onBlur={saveRename}
                  />
                ) : (
                  <button className="proj-open" onClick={() => void openP(p.id)} title={p.id === projectId ? 'Current project' : 'Open this project'}>
                    <b>{p.name}</b>
                    <span className="muted small">
                      {p.id === projectId ? `Open · ${count} structures` : `Edited ${new Date(p.updated).toLocaleDateString()}`}{user && !linked[p.id] ? ' · this device only' : ''}
                    </span>
                  </button>
                )}
                {user && !linked[p.id] && <button className="proj-icon" onClick={() => addProjects([p.id])} title="Add to my account" aria-label={`Add ${p.name} to my account`}><Icon name="plus" /></button>}
                <button className="proj-icon" onClick={() => setRenaming({ id: p.id, name: p.name })} title="Rename" aria-label={`Rename ${p.name}`}><Icon name="edit" /></button>
                <button className="proj-icon danger" onClick={() => remove(p.id, p.name)} title="Delete project" aria-label={`Delete ${p.name}`}><Icon name="close" /></button>
              </div>
            ))}
            {away.map((p) => (
              <div key={p.id} className="proj-item">
                <button className="proj-open" onClick={() => void openP(p.id)} title="Open this project from your account">
                  <b>{p.name}</b>
                  <span className="muted small">In your account · {new Date(p.updated).toLocaleDateString()}</span>
                </button>
                <button className="proj-icon danger" onClick={() => remove(p.id, p.name)} title="Delete project" aria-label={`Delete ${p.name}`}><Icon name="close" /></button>
              </div>
            ))}
          </div>
          <button className="proj-clear" disabled={!count} onClick={() => { close(); clearMap(); }} title="Remove every structure and line of the open project. It asks first"><Icon name="trash" /> Clear map…</button>
        </div>
      )}
    </div>
  );
}
