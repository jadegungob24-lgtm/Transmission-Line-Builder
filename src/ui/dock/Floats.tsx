import { Icon } from '../Icons';
import { hidePanel, placeFloat, raiseFloat, toggleGroup, useLayout } from '../layout';
import { startDrag } from './drag';
import { MenuButton, PanelTabs, tabMenu } from './Head';
import { menuUnder } from './menu';
import { Float, FLOAT_MIN, PANEL_NAME } from './model';
import { Slot } from './Slot';
import { useIsLayer } from '../viewLayers';

// Panels floating over the drawing. The heading moves the window (or the arrow keys on it), and the
// edges resize it. The style keeps a window inside the work area when the browser window is smaller.

const EDGES = [['w', -1, 0], ['e', 1, 0], ['s', 0, 1], ['sw', -1, 1], ['se', 1, 1]] as const;

export function Floats() {
  const { floats, narrow } = useLayout();
  if (narrow || !floats.length) return null;
  return <div className="floats">{[...floats].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true })).map((f) => <Window key={f.id} f={f} />)}</div>;
}

function Window({ f }: { f: Float }) {
  const isLayer = useIsLayer();
  const tabs = f.tabs.filter((id) => !isLayer(id));
  const on = f.on && !isLayer(f.on) ? f.on : tabs[0];
  if (!on) return null;
  const name = PANEL_NAME[on];
  const size = (e: React.PointerEvent, dx: number, dy: number) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = (e.currentTarget as Element).closest<HTMLElement>('.float')!;
    const room = el.parentElement!;
    const r = { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
    const [x0, y0] = [e.clientX, e.clientY];
    const move = (ev: PointerEvent) => {
      const w = Math.max(FLOAT_MIN.w, Math.min(dx < 0 ? r.x + r.w : room.clientWidth - r.x, r.w + (ev.clientX - x0) * dx));
      const h = Math.max(FLOAT_MIN.h, Math.min(room.clientHeight - r.y, r.h + (ev.clientY - y0) * dy));
      placeFloat(f.id, { ...(dx ? { w, x: dx < 0 ? r.x + r.w - w : r.x } : {}), ...(dy ? { h } : {}) });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  /** Arrow keys: on the heading they move the window, on the corner they resize it. */
  const arrows = (e: React.KeyboardEvent, what: 'move' | 'size') => {
    const dx = e.key === 'ArrowRight' ? 20 : e.key === 'ArrowLeft' ? -20 : 0;
    const dy = e.key === 'ArrowDown' ? 20 : e.key === 'ArrowUp' ? -20 : 0;
    if (!dx && !dy) return;
    e.preventDefault();
    e.stopPropagation();
    const el = (e.currentTarget as Element).closest<HTMLElement>('.float')!;
    const room = el.parentElement!;
    if (what === 'move') placeFloat(f.id, { x: Math.min(room.clientWidth - el.offsetWidth, el.offsetLeft + dx), y: Math.min(room.clientHeight - el.offsetHeight, el.offsetTop + dy) });
    else placeFloat(f.id, { w: Math.min(room.clientWidth - el.offsetLeft, el.offsetWidth + dx), h: Math.min(room.clientHeight - el.offsetTop, el.offsetHeight + dy) });
  };
  return (
    <section
      className={`float${f.open ? '' : ' shut'}`} data-group={f.id} aria-label={`${name}, floating`} onPointerDownCapture={() => raiseFloat(f.id)} onFocus={() => raiseFloat(f.id)}
      style={{ '--fx': `${f.x}px`, '--fy': `${f.y}px`, '--fw': `${f.w}px`, '--fh': f.open ? `${f.h}px` : '31px', zIndex: f.z } as React.CSSProperties}
    >
      <div className="side-head float-head" data-head onPointerDown={(e) => { if (!(e.target as Element).closest('button:not(.float-move)')) startDrag(e, f.tabs, f.id); }}>
        {tabs.length > 1 && <PanelTabs tabs={tabs} on={on} label="Floating panels" />}
        <button className="float-move" data-tab={tabs.length > 1 ? undefined : on} aria-label={`Move ${name}: arrow keys. Enter opens the menu`} onKeyDown={(e) => arrows(e, 'move')}
          onClick={(e) => { if (!e.detail) menuUnder(on, e.currentTarget); }} onContextMenu={(e) => { e.preventDefault(); tabMenu(e, on); }}>{tabs.length > 1 ? '' : name}</button>
        <MenuButton id={on} />
        <button className="panel-menu" onClick={() => toggleGroup({ float: f.id }, !f.open)} title={f.open ? `Fold ${name}` : `Open ${name}`} aria-label={f.open ? `Fold ${name}` : `Open ${name}`} aria-expanded={f.open}><Icon name="chevron" turn={f.open ? 'down' : undefined} /></button>
        <button className="panel-menu" onClick={() => hidePanel(on)} title={`Hide ${name}`} aria-label={`Hide ${name}`}><Icon name="close" /></button>
      </div>
      {f.open && <Slot tabs={tabs} on={on} slim tabbed={tabs.length > 1} />}
      {f.open && EDGES.map(([k, dx, dy]) => (
        <div
          key={k} className={`float-edge ${k}`} onPointerDown={(e) => size(e, dx, dy)}
          {...(k === 'se' ? { role: 'separator', 'aria-label': `Resize ${name}: arrow keys`, tabIndex: 0, onKeyDown: (e: React.KeyboardEvent) => arrows(e, 'size') } : { 'aria-hidden': true })}
        />
      ))}
    </section>
  );
}
