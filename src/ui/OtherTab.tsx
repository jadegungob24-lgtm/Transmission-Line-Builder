import { useEffect, useState } from 'react';
import { useStore } from '../core/store';
import { takeOver } from '../core/tabs';
import { flyHome } from '../map/navigation';
import { runtime } from '../map/runtime';
import { Modal } from './Modal';

/** Shown while another tab has this project: carry on here, or open another project. */
export function OtherTab() {
  const held = useStore((s) => s.held);
  const projects = useStore((s) => s.projects);
  const id = useStore((s) => s.projectId);
  const [list, setList] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setList(false); setBusy(false); }, [held]);
  if (!held) return null;
  const others = projects.filter((p) => p.id !== id);
  const home = () => window.setTimeout(() => runtime.map && flyHome(runtime.map), 50);
  return (
    <Modal label="Project open in another tab" className="other-tab" onClose={() => {}}>
      <div className="info-head"><b>{held === 'open' ? 'This project is already open in another tab' : 'This project was moved to another tab'}</b></div>
      <p>
        <b>{projects.find((p) => p.id === id)?.name ?? 'This project'}</b>{' '}
        {held === 'open' ? 'can be changed in one tab at a time, so that one does not overwrite the other.' : 'is now used there. This tab has stopped saving.'}
      </p>
      <p className="muted small">If you use it here, the other tab saves its work and waits. Changes in its panel that were not saved yet are not brought over.</p>
      <div className="info-actions">
        <button className="primary" disabled={busy} onClick={() => { setBusy(true); void takeOver(); }}>{busy ? 'Opening…' : 'Use it here'}</button>
        <button disabled={busy} aria-expanded={list} onClick={() => setList(!list)}>Open another project</button>
      </div>
      {list && (
        <div className="proj-list">
          <button className="proj-open" onClick={() => useStore.getState().newProject(`Project ${projects.length + 1}`)}><b>New project</b></button>
          {others.map((p) => (
            <button key={p.id} className="proj-open" onClick={() => { useStore.getState().openProject(p.id); home(); }}>
              <b>{p.name}</b> <span className="muted small">Edited {new Date(p.updated).toLocaleDateString()}</span>
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}
