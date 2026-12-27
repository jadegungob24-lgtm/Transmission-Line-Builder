import { useEffect } from 'react';
import { TRANSMISSION_VOLTAGES } from './catalog/voltages';
import { editDirty, redo, selectedKeys, undo, useHud, useStore } from './core/store';
import { MapView } from './map/MapView';
import { northUp, resetTilt, resetView } from './map/navigation';
import { runtime } from './map/runtime';
import { setView } from './map/views';
import { NavWidget } from './ui/NavWidget';
import { Dock, FullView, RunChecks } from './ui/Dock';
import { DragLayer } from './ui/dock/DragLayer';
import { useGlide } from './ui/dock/glide';
import { Floats } from './ui/dock/Floats';
import { PanelBodies } from './ui/dock/Panels';
import { setLayout, useLayout } from './ui/layout';
import { AccountDialogs } from './ui/Account';
import { OtherTab } from './ui/OtherTab';
import { nodesOf, remove } from './ui/explorer/actions';
import { ExplorerDialogs } from './ui/explorer/Dialogs';
import { Hint, Rain, Settings, Welcome } from './ui/Panels';
import { DrawPanel } from './ui/DrawPanel';
import { PlacingBar } from './ui/PlacingBar';
import { RoadLegend, RoadPanel } from './ui/RoadPanel';
import { ImportDialog } from './ui/ImportDialog';
import { SurveyImportHost } from './ui/SurveyImport';
import { focusSearch } from './ui/Search';
import { openCategory, Ribbon } from './ui/Ribbon';
import { StatusBar, TitleBar } from './ui/Shell';
import { Side } from './ui/Side';
import { Clearances } from './ui/Clearances';
import { ProjectDialogs } from './ui/ProjectDialogs';
import { Shortcuts } from './ui/Shortcuts';
import { Toast } from './ui/Toast';
import { MenuHost, openMenu } from './ui/ContextMenu';
import { mapItems, objectItems } from './ui/objectMenu';
import { Tooltips } from './ui/Tooltip';
import { useCovered } from './ui/viewLayers';
import { ViewTabs } from './ui/ViewTabs';

runtime.menu = (at, key, p) => openMenu(at, key ? objectItems(key, 'map') : mapItems(p));

// Keys that move the camera while held down (checked every frame).
const HELD_KEYS = new Set([
  'w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright',
  '+', '=', '-', '_', 'pageup', 'pagedown',
]);

export default function App() {
  const settings = useLayout((s) => s.settings);
  const max = useLayout((s) => s.max);
  const narrow = useLayout((s) => s.narrow);
  const covered = useCovered();
  useGlide();
  const shortcuts = useLayout((s) => s.shortcuts);
  const clearances = useLayout((s) => s.clearances);
  const showWelcome = useStore((s) => s.showWelcome);
  const set = useStore((s) => s.set);

  useEffect(() => {
    const held = new Set<string>();
    let shift = false;
    let raf = 0;

    const tick = () => {
      const nav = runtime.nav;
      if (nav && held.size) {
        const has = (...k: string[]) => k.some((x) => held.has(x));
        const PAN = 12;
        const right = (has('d', 'arrowright') ? 1 : 0) - (has('a', 'arrowleft') ? 1 : 0);
        const down = (has('s', 'arrowdown') ? 1 : 0) - (has('w', 'arrowup') ? 1 : 0);
        let pan: [number, number] = [right * PAN, down * PAN];
        let rotate = (has('e') ? 1.5 : 0) - (has('q') ? 1.5 : 0);
        let tilt = 0;
        if (shift) {
          // Google Earth: Shift + arrows rotates (left/right) and tilts (up/down)
          rotate += right * 1.5;
          tilt = -down * 1.2;
          pan = [0, 0];
        }
        const zoom = (has('+', '=', 'pageup') ? 0.035 : 0) - (has('-', '_', 'pagedown') ? 0.035 : 0);
        nav.keyboardStep(pan, rotate, tilt, zoom);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    const down = (e: KeyboardEvent) => {
      shift = e.shiftKey;
      const tag = (e.target as HTMLElement).tagName;
      const ticking = tag === 'INPUT' && (e.target as HTMLInputElement).type === 'checkbox';
      if ((tag === 'INPUT' && !ticking) || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (document.querySelector('[aria-modal=true]')) return; // a window is open over the map
      const k = e.key.toLowerCase();
      const s = useStore.getState();

      if ((e.ctrlKey || e.metaKey) && k === 'f') {
        e.preventDefault();
        focusSearch();
        return;
      }
      // Ctrl+Z undo · Ctrl+Y / Ctrl+Shift+Z redo
      if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y')) {
        e.preventDefault();
        const done = k === 'y' || e.shiftKey ? redo() : undo();
        if (done) runtime.ctrl?.refresh();
        useHud.setState({ msg: done ? (k === 'y' || e.shiftKey ? 'Redone · Ctrl+Z to undo' : 'Undone · Ctrl+Y to redo') : k === 'y' || e.shiftKey ? 'Nothing to redo' : 'Nothing to undo', ok: done });
        window.setTimeout(() => {
          const h = useHud.getState();
          if (/^(Undone|Redone|Nothing to)/.test(h.msg)) useHud.setState({ msg: '', ok: true });
        }, 1800);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const covered = useLayout.getState().full != null; // another view hides the map: leave its camera alone
      if (HELD_KEYS.has(k)) {
        if (covered) return;
        held.add(k);
        e.preventDefault();
        return;
      }
      const map = runtime.map;
      switch (k) {
        case 'escape': {
          // Cancel a construction action first; otherwise leave a fly-in view
          // (Laguna map behaviour), otherwise just clear the selection.
          const busy = s.tool !== 'select' || s.movingId || s.chainFrom;
          if (!busy && !covered && runtime.nav?.canExitView) runtime.nav.exitView();
          else runtime.ctrl?.cancel();
          break;
        }
        case 'r':
          if (covered) break;
          runtime.nav?.forgetReturn();
          if (map) resetView(map);
          break;
        case 't': runtime.ctrl?.rotate(e.shiftKey ? -15 : 15); break;
        case 'v': s.setTool('select'); break;
        case 'm': s.setTool('move'); break;
        case 'x': s.setTool('bulldoze'); break;
        case 'c': s.setTool('connect'); break;
        case 'l': s.setTool(s.tool === 'ruler' ? 'select' : 'ruler'); break;
        case 'k': s.setTool(s.tool === 'unstring' ? 'select' : 'unstring'); break;
        case 'p': s.setTool(s.tool === 'draw' ? 'select' : 'draw'); break;
        case 'g': s.setTool(s.tool === 'road' ? 'select' : 'road'); break;
        case 'n': if (map && !covered) northUp(map); break;
        case 'u': if (map && !covered) resetTilt(map); break;
        case '?': e.preventDefault(); setLayout({ shortcuts: true }); break;
        case '/': e.preventDefault(); focusSearch(); break;
        case '1': setView('top'); break;
        case '2': setView('iso'); break;
        case '3': setView('ground'); break;
        case 'enter':
          if (tag === 'BUTTON') break; // Enter presses the focused button
          if (runtime.draw?.finish()) break;
          if (runtime.roads?.finishKey()) break;
          if (editDirty(s) && !s.movingId) s.saveEdit();
          break;
        case 'delete':
        case 'backspace':
          if (s.tool === 'ruler' || s.tool === 'draw') { runtime.draw?.deleteKey(); break; }
          if (s.tool === 'road') { runtime.roads?.deleteKey(); break; }
          if (s.multi.length <= 1 && s.selected?.kind === 'structure') s.removeStructure(s.selected.id);
          else if (s.multi.length <= 1 && s.selected?.kind === 'span') s.removeSpan(s.selected.id);
          else remove(nodesOf(selectedKeys(s)));
          break;
        case '[':
        case ']': {
          const i = TRANSMISSION_VOLTAGES.indexOf(s.voltage);
          const n = TRANSMISSION_VOLTAGES[Math.max(0, Math.min(TRANSMISSION_VOLTAGES.length - 1, i + (k === ']' ? 1 : -1)))];
          s.setVoltage(n);
          break;
        }
        default:
          if (/^f[1-4]$/.test(k)) {
            e.preventDefault();
            openCategory(parseInt(k.slice(1)) - 1);
          }
      }
    };
    const up = (e: KeyboardEvent) => {
      shift = e.shiftKey;
      held.delete(e.key.toLowerCase());
      // Shift changes e.key for some keys ('+' / '='), so release both forms
      if (e.key === '=' || e.key === '+') { held.delete('='); held.delete('+'); }
      if (e.key === '-' || e.key === '_') { held.delete('-'); held.delete('_'); }
    };
    const blur = () => {
      held.clear();
      shift = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);

  return (
    <div className={`app${max ? ' max' : ''}`}>
      <TitleBar />
      <Ribbon />
      {narrow && <ViewTabs />}
      <div className="work">
        <Side side="left" />
        {/* the tabs belong to the drawing: one column with it */}
        <div className="centre-col">
          {!narrow && <ViewTabs />}
          <main className="centre">
            <Dock side="top" />
            <div className={`stage${covered ? ' covered' : ''}`}>
              <MapView />
              <Rain />
              <NavWidget />
              <Hint />
              <PlacingBar />
              <DrawPanel />
              <RoadPanel />
              <RoadLegend />
            </div>
            <Toast />
            <Dock side="bottom" />
            <FullView />
          </main>
        </div>
        <Side side="right" />
        <Floats />
      </div>
      <PanelBodies />
      <RunChecks />
      <DragLayer />
      <StatusBar />
      <ImportDialog />
      <ExplorerDialogs />
      <MenuHost />
      <SurveyImportHost />
      {settings && <Settings onClose={() => setLayout({ settings: false })} />}
      {shortcuts && <Shortcuts />}
      {clearances && <Clearances />}
      <ProjectDialogs />
      <AccountDialogs />
      <OtherTab />
      {showWelcome && <Welcome onClose={() => set({ showWelcome: false })} />}
      <Tooltips />
    </div>
  );
}
