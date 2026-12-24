import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MenuItem, openMenu } from '../ContextMenu';
import { Icon } from '../Icons';
import { clampDock, hidePanel, setLayout, showPanel, useLayout } from '../layout';
import { Modal } from '../Modal';
import { say } from '../actions';
import { isShown, PANEL_IDS, PANEL_NAME, spotOf } from './model';
import { allPresets, BUILT_IN, nameTaken, remove, rename, restoreDefault, saveNew, saveOver, switchTo, useOwn } from './presets';

// The Workspace group on the View tab: which arrangement is used, the user's own ones, and every panel.

const under = (e: React.MouseEvent) => { const r = e.currentTarget.getBoundingClientRect(); return { x: r.left, y: r.bottom + 4 }; };
const FULL = 'The browser refused to store it (storage full or blocked)';

export function WorkspaceTools() {
  const s = useLayout();
  const own = useOwn((q) => q.list);
  const [naming, setNaming] = useState<{ id?: string; name: string } | null>(null);
  const list = allPresets(own);
  const current = list.find((p) => p.id === s.preset);
  /** Something was moved since it was chosen. */
  const changed = useMemo(() => {
    if (!current) return true;
    const a = current.layout();
    const look = (q: Pick<typeof s, 'places' | 'floats' | 'hidden' | 'leftW' | 'rightW' | 'dockH' | 'topH'>) => JSON.stringify([
      Object.values(q.places).map((g) => [g.tabs, g.tabs.length ? g.on : 0, g.tabs.length ? g.open : 0]), q.floats.map((f) => [f.tabs, f.on, f.open, f.x, f.y, f.w, f.h]),
      PANEL_IDS.filter((id) => q.hidden[id]), q.leftW, q.rightW, clampDock(q.dockH), clampDock(q.topH),
    ]);
    return look(a) !== look(s);
  }, [current, s]);
  const mine = own.find((p) => p.id === s.preset);
  if (s.narrow) return null;

  const manage = (): MenuItem[] => [
    { icon: 'plus', label: 'Save as a new workspace…', run: () => setNaming({ name: '' }) },
    ...(mine ? [
      { icon: 'save' as const, label: `Save the changes to ${mine.name}`, off: changed ? undefined : 'Nothing was moved', run: () => { if (saveOver(mine.id)) say(`Saved ${mine.name}`); else say(FULL, false); } },
      { icon: 'edit' as const, label: `Rename ${mine.name}…`, run: () => setNaming({ id: mine.id, name: mine.name }) },
      { icon: 'trash' as const, label: `Delete ${mine.name}`, danger: true, run: () => { if (confirm(`Delete the workspace "${mine.name}"? The panels stay where they are.`) && !remove(mine.id)) say(FULL, false); } },
    ] : []),
    null,
    ...(current ? [{ icon: 'undo' as const, label: `Put ${current.name} back as it was`, off: changed ? undefined : 'Nothing was moved', run: () => switchTo(current.id) }] : []),
    { icon: 'resetView', label: 'Restore the default workspace', run: restoreDefault },
  ];
  const panels = (): MenuItem[] => PANEL_IDS.map((id) => {
    const there = spotOf(s, id) != null;
    return { icon: 'plus', label: PANEL_NAME[id], on: there, run: () => (there ? hidePanel(id) : showPanel(id)) };
  });
  return (
    <div className="ws">
      <select aria-label="Workspace" title="Where the panels are. Your own workspaces are kept in this browser" value={current?.id ?? ''} onChange={(e) => switchTo(e.target.value)}>
        {!current && <option value="" disabled>Not saved</option>}
        <optgroup label="Standard">{BUILT_IN.map((p) => <option key={p.id} value={p.id}>{p.name}{changed && p.id === s.preset ? ' (changed)' : ''}</option>)}</optgroup>
        {own.length > 0 && <optgroup label="Your own">{own.map((p) => <option key={p.id} value={p.id}>{p.name}{changed && p.id === s.preset ? ' (changed)' : ''}</option>)}</optgroup>}
      </select>
      <div>
        <button className="btn" aria-haspopup="menu" title="Save, rename, delete or restore a workspace" onClick={(e) => openMenu(under(e), manage())}>Manage <Icon name="chevron" turn="down" /></button>
        <button className="btn" aria-haspopup="menu" title="Show or hide each panel" onClick={(e) => openMenu(under(e), panels())}>Panels <Icon name="chevron" turn="down" /></button>
        <button className="btn" aria-pressed={s.max} title={s.max ? 'Bring the panels back' : 'Hide every panel until you bring them back'} aria-label={s.max ? 'Bring the panels back' : 'Maximize the drawing'} onClick={() => setLayout({ max: !s.max })}><Icon name={s.max ? 'unmaximize' : 'maximize'} /></button>
      </div>
      {naming && createPortal(<NameDialog {...naming} onClose={() => setNaming(null)} />, document.body)}
    </div>
  );
}

function NameDialog({ id, name, onClose }: { id?: string; name: string; onClose: () => void }) {
  const [v, setV] = useState(name);
  const [tried, setTried] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.select(), []);
  const wrong = !v.trim() ? 'Enter a name.' : nameTaken(v, id) ? 'Another workspace has this name.' : null;
  const save = () => {
    if (wrong) return setTried(true);
    if (!(id ? rename(id, v) : saveNew(v))) say(FULL, false);
    onClose();
  };
  return (
    <Modal label={id ? 'Rename the workspace' : 'Save as a new workspace'} className="ws-dlg" onClose={onClose}>
      <h2>{id ? 'Rename the workspace' : 'Save as a new workspace'}</h2>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label>Name<input ref={field} maxLength={40} value={v} aria-invalid={tried && !!wrong} aria-describedby="ws-wrong" onChange={(e) => setV(e.target.value)} /></label>
        <p id="ws-wrong" className="bad small" role="alert">{tried && wrong}</p>
        <div className="ws-do"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn on">{id ? 'Rename' : 'Save'}</button></div>
      </form>
    </Modal>
  );
}
