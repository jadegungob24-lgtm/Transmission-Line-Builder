import { useLayoutEffect, useRef, useState } from 'react';
import { startDrag } from './dock/drag';
import { MenuButton, PanelTabs, tabMenu } from './dock/Head';
import { PANEL_NAME } from './dock/model';
import { Slot } from './dock/Slot';
import { clampSide, drawnTree, setLayout, showPanel, toggleGroup, useLayout } from './layout';
import { moveTime } from './motion';
import { Icon } from './Icons';

// The panels at the left or right: a heading (or tabs, when there are several) with a menu and a hide
// button, and an edge to drag (or arrow keys) to change the width. Hidden, they leave a slim bar that
// brings them back.

export function Side({ side }: { side: 'left' | 'right' }) {
  const s = useLayout();
  const g = drawnTree(s).places[side];
  // one that fills the workspace is not here meanwhile
  const tabs = g.tabs.filter((id) => id !== s.full);
  const on = g.on && g.on !== s.full ? g.on : tabs[0];
  const open = g.open && tabs.length > 0;
  const key = side === 'left' ? 'leftW' : 'rightW';
  const width = s[key];
  const box = useRef<HTMLElement>(null);
  const out = side === 'left' ? 1 : -1; // the way the edge moves to widen the panel

  // Hidden: it slides away first and gives up its place after, so the map is resized once.
  // Shown: it takes its place at once and slides in. Not when the app opens.
  const [there, setThere] = useState(open);
  const [slid, setSlid] = useState(false);
  useLayoutEffect(() => {
    if (open === there) return;
    setSlid(true);
    if (open) return setThere(true);
    const t = window.setTimeout(() => setThere(false), moveTime(200));
    return () => window.clearTimeout(t);
  }, [open, there]);

  if (!on) return null;
  const several = tabs.length > 1;
  const title = several ? `${side} panels` : PANEL_NAME[on];
  if (!there) {
    const bar = (id: typeof on) => (
      <button key={id} className={`side-rail ${side}-rail`} onClick={() => (s.narrow ? setLayout({ [side]: true }) : showPanel(id))} title={`Show ${PANEL_NAME[id]}`} aria-label={`Show ${PANEL_NAME[id]}`} aria-expanded={false}
        onContextMenu={(e) => { e.preventDefault(); if (!s.narrow) tabMenu(e, id); }} data-group={several ? undefined : side}>
        <Icon name="chevron" turn={side === 'left' ? undefined : 'left'} />
        <span className="side-rail-name" aria-hidden>{PANEL_NAME[id]}</span>
      </button>
    );
    return several ? <div className={`side-rails ${side}-rail`} data-group={side}>{tabs.map(bar)}</div> : bar(on);
  }

  const now = () => box.current!.getBoundingClientRect().width;
  const drag = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = now();
    const move = (ev: PointerEvent) => setLayout({ [key]: clampSide(w0 + (ev.clientX - x0) * out) });
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  return (
    <aside ref={box} className={`${side}${!open ? ' going' : slid ? ' coming' : ''}`} data-group={side} aria-label={several ? `Panels at the ${side}` : title} style={width ? ({ '--side-w': `${width}px` } as React.CSSProperties) : undefined}>
      <div className="side-head" data-head onPointerDown={(e) => { if (!(e.target as Element).closest('button')) startDrag(e, tabs); }} onContextMenu={(e) => { if (!s.narrow) { e.preventDefault(); tabMenu(e, on); } }}>
        {several ? <PanelTabs tabs={tabs} on={on} label={`Panels at the ${side}`} /> : <b data-tab={on}>{title}</b>}
        <MenuButton id={on} />
        <button className="side-hide" onClick={() => toggleGroup(side, false)} title={`Hide ${title}`} aria-label={`Hide ${title}`}><Icon name="hidePanel" className={side === 'left' ? '' : 'flip'} /></button>
      </div>
      <Slot tabs={tabs} on={on} slim tabbed={several} />
      <div
        className="side-grip" role="separator" aria-orientation="vertical" aria-label={`Resize ${title}`} tabIndex={0}
        title="Drag to resize, double-click to reset" onPointerDown={drag} onDoubleClick={() => setLayout({ [key]: null })}
        onKeyDown={(e) => {
          const d = e.key === 'ArrowRight' ? 20 : e.key === 'ArrowLeft' ? -20 : 0;
          if (d) { e.preventDefault(); e.stopPropagation(); setLayout({ [key]: clampSide(now() + d * out) }); }
        }}
      />
    </aside>
  );
}
