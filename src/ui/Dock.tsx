import { useLayoutEffect, useRef } from 'react';
import { startDrag } from './dock/drag';
import { MenuButton, PanelTabs, tabMenu } from './dock/Head';
import { isDockTab, PANEL_NAME } from './dock/model';
import { Slot } from './dock/Slot';
import { letGo, useLeaving } from './dock/glide';
import { clampDock, DockTab, drawnTree, setLayout, toggleGroup, useLayout } from './layout';
import { moveLayers, useCovered, useIsLayer, useLayers } from './viewLayers';
import { Icon } from './Icons';

export { ChecksPanel, RunChecks, showOnMap, useCheckList } from './Checks';

// The panels below and above the drawing (as the app opens: tower schedule, line quantities, plan and
// profile, and the design checks, below it), and the view that fills the workspace when it is opened
// from the view tabs. The design checks themselves are in Checks.tsx.

/** The least height of the drawing, and of a panel squeezed by it (px): as in workspace.css. */
const STAGE_MIN = 90;
const DOCK_LEAST = 100;

export function Dock({ side }: { side: 'top' | 'bottom' }) {
  const s = useLayout();
  const { tabs, on, open: set } = drawnTree(s).places[side];
  // folded or put aside, it slides away first with what is in it
  const [open, going] = useLeaving(set && !s.max);
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (!going) letGo(box.current); }, [going]);
  const isLayer = useIsLayer();
  const covered = useCovered();
  // folded at the bottom nothing stays: the view tabs above the map have the same names. A panel without a view tab keeps its handle
  const whole = s.max || (side === 'bottom' && tabs.every(isDockTab));
  if (!tabs.length || (!open && whole)) return null;
  const key = side === 'top' ? 'topH' : 'dockH';
  const up = side === 'bottom' ? 1 : -1; // the way the edge moves to make it higher
  const height = s[key];
  const front = on ?? tabs[0];
  /** Its height now, and the way to change it: the drawing and the panel opposite keep their room. */
  const sizer = (grip: Element) => {
    const box = grip.parentElement!;
    const other = box.parentElement!.querySelector<HTMLElement>(side === 'top' ? '.bottom-dock' : '.top-dock');
    const h = other?.offsetHeight ?? 0;
    // on a low window the two are drawn lower than they are set
    if (other && !other.classList.contains('shut')) setLayout({ [side === 'top' ? 'dockH' : 'topH']: h });
    const room = box.parentElement!.offsetHeight - h - STAGE_MIN;
    return { h0: box.offsetHeight, set: (v: number) => setLayout({ [key]: Math.min(clampDock(v), h ? Math.max(DOCK_LEAST, room) : Infinity) }) };
  };
  const drag = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const y0 = e.clientY;
    const { h0, set } = sizer(e.currentTarget);
    const move = (ev: PointerEvent) => set(h0 + (y0 - ev.clientY) * up);
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  const words = `the ${side} panel`;
  return (
    <section ref={box} className={`dock ${side}-dock${open ? '' : ' shut'}${going ? ' going' : ''}${covered ? ' covered' : ''}`} data-whole={whole || undefined} data-group={s.full ? undefined : side} style={open ? { height } : undefined} aria-label={side === 'top' ? 'Top panel' : 'Bottom panel'}>
      {open && (
        <div className="dock-grip" role="separator" aria-orientation="horizontal" aria-label="Resize the panel" tabIndex={0} onPointerDown={drag}
          onKeyDown={(e) => {
            const d = e.key === 'ArrowUp' ? 20 : e.key === 'ArrowDown' ? -20 : 0;
            if (d) { e.preventDefault(); e.stopPropagation(); const { h0, set } = sizer(e.currentTarget); set(h0 + d * up); }
          }} />
      )}
      <div className="dock-tabs" data-head onPointerDown={(e) => { if (!(e.target as Element).closest('button')) startDrag(e, tabs); }} onContextMenu={(e) => { if (!s.narrow) { e.preventDefault(); tabMenu(e, front); } }}>
        <PanelTabs tabs={tabs} on={set ? on : null} label={side === 'top' ? 'Top panel' : 'Bottom panel'} />
        <div>
          <MenuButton id={front} />
          <button className="dock-shut" onClick={() => { toggleGroup(side, !set); if (whole) document.querySelector<HTMLElement>('.vtabs-with')?.focus({ preventScroll: true }); }} title={set ? 'Hide this panel' : 'Show this panel'} aria-label={`${set ? 'Hide' : 'Show'} ${words}`}><Icon name="chevron" turn={set === (side === 'bottom') ? 'down' : 'up'} /></button>
        </div>
      </div>
      {open && <Slot tabs={tabs.filter((id) => !isLayer(id))} on={covered || (on && isLayer(on)) ? null : on} tabbed />}
    </section>
  );
}

/** The panel that fills the workspace as a view, and for a moment the one it takes over from (ui/viewLayers.ts). */
export function FullView() {
  const layers = useLayers((s) => s.layers);
  const els = useRef(new Map<DockTab, HTMLElement>());
  useLayoutEffect(() => {
    // what is going, or lies under another layer, can no longer be clicked or reached by keyboard
    layers.forEach((q, i) => { const el = els.current.get(q.id); if (el) el.inert = q.out || layers.slice(i + 1).some((r) => !r.out); });
    moveLayers(els.current);
  }, [layers]);
  return <>{layers.map((q) => (
    <section key={q.id} ref={(el) => { if (el) els.current.set(q.id, el); else els.current.delete(q.id); }} className={`dock full${q.out ? ' out' : ''}`} aria-label={PANEL_NAME[q.id]}>
      <Slot tabs={[q.id]} on={q.id} />
    </section>
  ))}</>;
}
