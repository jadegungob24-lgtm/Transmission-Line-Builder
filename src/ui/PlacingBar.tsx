import { DEF_BY_ID } from '../catalog/structures';
import { VOLTAGES } from '../catalog/voltages';
import { useStore } from '../core/store';

// The options of placing, over the map while a tool that uses them is on. Everything around it stays where it is.

export function PlacingBar() {
  const tool = useStore((s) => s.tool);
  const defId = useStore((s) => s.buildDefId);
  const voltage = useStore((s) => s.voltage);
  const autoConnect = useStore((s) => s.autoConnect);
  const autoOrient = useStore((s) => s.autoOrient);
  const set = useStore((s) => s.set);
  const def = defId ? DEF_BY_ID[defId] : null;
  const places = tool === 'build' && def?.role === 'line';
  if (!places && tool !== 'connect' && tool !== 'route') return null;
  const name = tool === 'connect' ? 'String conductors' : tool === 'route' ? `Auto route, ${def?.short ?? ''}` : def!.short;
  return (
    <div className="placing panel" role="group" aria-label="Options while placing">
      <b>{name}, {VOLTAGES[voltage].label}</b>
      {places && <label className="rcheck" title="Each new structure is strung to the one before it"><input type="checkbox" checked={autoConnect} onChange={(e) => set({ autoConnect: e.target.checked })} /> Connect to the last tower</label>}
      <label className="rcheck" title="Structures turn with the direction of the line"><input type="checkbox" checked={autoOrient} onChange={(e) => set({ autoOrient: e.target.checked })} /> Turn crossarms to the line</label>
      <button className="btn" onClick={() => useStore.getState().setTool('select')} title="End this tool and go back to Select (V)">Finish</button>
    </div>
  );
}
