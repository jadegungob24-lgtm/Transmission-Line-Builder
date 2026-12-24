import { useEffect, useRef, useState } from 'react';
import { clampSide, setLayout, useLayout } from './layout';
import { moveTime } from './motion';
import { Icon } from './Icons';

// A side panel: a heading with a hide button, a scrolling body, and an edge to drag
// (or arrow keys) to change its width. Hidden, it leaves a slim bar that brings it back.

export function Side({ side, title, children }: { side: 'left' | 'right'; title: string; children: React.ReactNode }) {
  const open = useLayout((s) => s[side]);
  const key = side === 'left' ? 'leftW' : 'rightW';
  const width = useLayout((s) => s[key]);
  const box = useRef<HTMLElement>(null);
  const out = side === 'left' ? 1 : -1; // the way the edge moves to widen the panel
  const show = (v: boolean) => setLayout({ [side]: v });

  // Hidden: it slides away first and gives up its place after, so the map is resized once.
  // Shown: it takes its place at once and slides in. Not when the app opens.
  const [there, setThere] = useState(open);
  const [slid, setSlid] = useState(false);
  useEffect(() => {
    if (open === there) return;
    setSlid(true);
    if (open) return setThere(true);
    const t = window.setTimeout(() => setThere(false), moveTime(200));
    return () => window.clearTimeout(t);
  }, [open, there]);

  if (!there) {
    return (
      <button className={`side-rail ${side}-rail`} onClick={() => show(true)} title={`Show ${title}`} aria-label={`Show ${title}`} aria-expanded={false}>
        <Icon name="chevron" turn={side === 'left' ? undefined : 'left'} />
        <span className="side-rail-name" aria-hidden>{title}</span>
      </button>
    );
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
    <aside ref={box} className={`${side}${!open ? ' going' : slid ? ' coming' : ''}`} aria-label={title} style={width ? ({ '--side-w': `${width}px` } as React.CSSProperties) : undefined}>
      <div className="side-head">
        <b>{title}</b>
        <button className="side-hide" onClick={() => show(false)} title={`Hide ${title}`} aria-label={`Hide ${title}`}><Icon name="hidePanel" className={side === 'left' ? '' : 'flip'} /></button>
      </div>
      <div className="side-body">{children}</div>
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
