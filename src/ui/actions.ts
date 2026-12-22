import { fillElevations, missingElevations } from '../core/elevations';
import { useHud, useStore } from '../core/store';
import { flyTo } from '../map/runtime';
import { exportDwg, exportKmz, exportScheduleXlsx } from './Schedule';

// Actions reached from more than one place (ribbon, settings, welcome window, dock).

/** Show a message in the hint line for a moment. */
export function say(msg: string, ok = true) {
  useHud.setState({ msg, ok });
  window.setTimeout(() => { if (useHud.getState().msg === msg) useHud.setState({ msg: '', ok: true }); }, 4000);
}

const count = () => Object.keys(useStore.getState().structures).length;

/** Load the demo line, asking first when the project already has work in it. */
export function loadDemo(): boolean {
  const n = count();
  if (n && !confirm(`Replace the ${n} structure${n === 1 ? '' : 's'} in this project with the demo line?\n\nTo keep them, cancel and create a new project first.`)) return false;
  const c = useStore.getState().loadDemo();
  flyTo(c.lng, c.lat, 13.2);
  return true;
}

export function clearMap() {
  if (confirm('Remove every structure and line?')) useStore.getState().clearAll();
}

export function backupJson() {
  const s = useStore.getState();
  const name = (s.projects.find((p) => p.id === s.projectId)?.name ?? 'network').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'network';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([s.exportSave()], { type: 'application/json' }));
  a.download = `${name}.json`;
  a.click();
  const url = a.href;
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function restoreJson() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    const n = count();
    if (n && !confirm(`Replace the ${n} structure${n === 1 ? '' : 's'} in this project with "${f.name}"?`)) return;
    const ok = useStore.getState().importSave(await f.text());
    say(ok ? `Loaded ${f.name}` : `${f.name} is not a valid network file`, ok);
  };
  input.click();
}

/** Export, making sure every ground elevation has been read first. */
export async function runExport(kind: 'xlsx' | 'kmz' | 'dwg'): Promise<void> {
  if (!count()) return say('Nothing to export yet', false);
  if (missingElevations()) await fillElevations();
  const n = missingElevations();
  if (n && kind !== 'kmz' && !confirm(`The ground elevation of ${n} structure${n === 1 ? '' : 's'} could not be read, so ${n === 1 ? 'it' : 'they'} will be exported as 0 m.\n\nExport anyway?`)) return;
  try {
    if (kind === 'xlsx') await exportScheduleXlsx();
    else if (kind === 'kmz') exportKmz();
    else await exportDwg();
  } catch {
    say('Export failed. Please try again.', false);
  }
}
