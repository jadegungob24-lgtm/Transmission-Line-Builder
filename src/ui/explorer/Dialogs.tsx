import { useState } from 'react';
import { currentTree } from '../../core/explorerTree';
import { MAX_FOLDER_NAME } from '../../core/explorer';
import { useStore } from '../../core/store';
import { withBusy } from '../busy';
import { Modal } from '../Modal';
import { canDrop, countWords, deletePlan, nodesOf, setOpen, useExplorerUi } from './actions';
import { Icon } from '../Icons';

// The explorer's two windows: confirm a deletion, and choose a folder to move things to.

const close = () => useExplorerUi.setState({ dialog: null });
const what = (nodes: { name: string }[]) => (nodes.length === 1 ? `"${nodes[0].name}"` : `${nodes.length} selected objects`);

export function ExplorerDialogs() {
  const d = useExplorerUi((s) => s.dialog);
  if (!d) return null;
  return d.kind === 'delete' ? <DeleteDialog keys={d.keys} /> : <MoveDialog keys={d.keys} />;
}

function DeleteDialog({ keys }: { keys: string[] }) {
  const [nodes] = useState(() => nodesOf(keys));
  const [plan] = useState(() => deletePlan(nodes));
  const folder = nodes.length === 1 && nodes[0].kind === 'folder' ? nodes[0] : null;
  const s = useStore.getState();
  const all = () => {
    close();
    void withBusy(`Deleting ${countWords(plan.objects)}`, () => s.removeObjects(plan.objects, plan.folders), plan.objects.length > 200);
  };
  const only = () => { s.choose(null); s.removeFolder(folder!.key.slice(2)); close(); };
  const more = folder ? plan.objects.length > 0 || plan.folders.length > 1 : false;
  const inner = plan.folders.length - (folder ? 1 : 0);
  const list = [countWords(plan.objects), inner > 0 ? `${inner} folder${inner > 1 ? 's' : ''}` : ''].filter(Boolean).join(', ');
  return (
    <Modal label="Delete" className="xt-dlg" onClose={close}>
      <div className="info-head"><b>Delete {what(nodes)}?</b><button className="x" onClick={close} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      {folder && !more ? <p>The folder is empty.</p> : <p>{folder ? 'It contains' : 'This deletes'} {list || 'nothing else'}{folder ? '.' : ' from the project.'}</p>}
      {plan.extra > 0 && <p>{plan.extra} more span{plan.extra > 1 ? 's' : ''} strung to {plan.extra > 1 ? 'these structures go' : 'it goes'} too.</p>}
      {plan.kept > 0 && <p>{plan.kept} structure{plan.kept > 1 ? 's' : ''} shared with another line stay{plan.kept > 1 ? '' : 's'}.</p>}
      <p className="muted small">To only take something off the map, hide it instead. Ctrl+Z brings back what was deleted.</p>
      <div className="info-actions">
        {folder && more && <button className="primary" onClick={only}>Delete the folder, keep what is in it</button>}
        <button className="danger" onClick={all}>{folder && more ? 'Delete the folder and everything in it' : 'Delete'}</button>
        <button onClick={close}>Cancel</button>
      </div>
    </Modal>
  );
}

const NEW = '+';
function MoveDialog({ keys }: { keys: string[] }) {
  const [nodes] = useState(() => nodesOf(keys));
  const [folders] = useState(() => {
    const out: { id: string; label: string }[] = [];
    const add = (list: ReturnType<typeof currentTree>['top'], depth: number) => list.forEach((n) => {
      if (n.kind !== 'folder') return;
      const id = n.key.slice(2);
      if (canDrop(keys, id)) out.push({ id, label: `${'\u00a0\u00a0\u00a0'.repeat(depth)}${n.name}` });
      add(n.children!, depth + 1);
    });
    add(currentTree().top, 0);
    return out;
  });
  const [to, setTo] = useState(folders[0]?.id ?? NEW);
  const [name, setName] = useState('');
  const move = (e: React.FormEvent) => {
    e.preventDefault();
    const s = useStore.getState();
    const id = to === NEW ? s.putFolder({ name }) : to;
    s.moveTo(keys, id);
    setOpen([`f:${id}`], true);
    close();
  };
  return (
    <Modal label="Move to folder" className="xt-dlg" onClose={close}>
      <div className="info-head"><b>Move {what(nodes)}</b><button className="x" onClick={close} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <form onSubmit={move}>
        <label className="xt-field"><span>To folder</span>
          <select value={to} onChange={(e) => setTo(e.target.value)}>
            {folders.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            <option value={NEW}>New folder…</option>
          </select>
        </label>
        {to === NEW && <label className="xt-field"><span>Folder name</span><input value={name} maxLength={MAX_FOLDER_NAME} placeholder="New folder" onChange={(e) => setName(e.target.value)} /></label>}
        <p className="muted small">Moving only changes this list, not where anything stands on the map.</p>
        <div className="info-actions"><button className="primary" type="submit">Move</button><button type="button" onClick={close}>Cancel</button></div>
      </form>
    </Modal>
  );
}
