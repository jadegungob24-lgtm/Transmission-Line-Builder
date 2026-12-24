import { useEffect, useRef, useState } from 'react';
import { Icon } from '../Icons';
import { COL_BY_ID, COLS, GROUPS, SETS } from './columns';
import { applySet, resetView, showCol, stepCol, useView } from './view';

/** Which columns show, and in what order. Remembered in this browser. */
export function ColumnsMenu({ under, onClose }: { under: DOMRect; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const { shown, order } = useView();
  const [tab, setTab] = useState<'choose' | 'order'>('choose');
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const out = (e: Event) => { if (!box.current?.contains(e.target as Node) && !(e.target as Element).closest?.('.sg-bar [aria-expanded=true]')) close.current(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close.current(); } };
    window.addEventListener('pointerdown', out, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', out, true); window.removeEventListener('keydown', key, true); };
  }, []);
  const h = 380;
  const up = under.bottom + h > window.innerHeight;
  return (
    <div ref={box} className="sg-cols panel" role="dialog" aria-label="Columns" style={{ left: Math.max(6, Math.min(under.left, window.innerWidth - 306)), maxHeight: Math.min(h, window.innerHeight - 12), ...(up ? { bottom: Math.max(6, Math.min(window.innerHeight - under.top + 4, window.innerHeight - h - 6)) } : { top: under.bottom + 4 }) }}>
      <div className="sg-sets">{SETS.map((s) => <button key={s.id} className="btn" title={s.title} onClick={() => applySet(s.cols)}>{s.label}</button>)}</div>
      <div className="seg" role="group" aria-label="Columns">
        <button className={tab === 'choose' ? 'on' : ''} aria-pressed={tab === 'choose'} onClick={() => setTab('choose')}>Choose</button>
        <button className={tab === 'order' ? 'on' : ''} aria-pressed={tab === 'order'} onClick={() => setTab('order')}>Order</button>
      </div>
      <div className="sg-cols-list">
        {tab === 'choose' ? GROUPS.map((g) => (
          <fieldset key={g}>
            <legend>{g}</legend>
            {COLS.filter((c) => c.group === g).map((c) => (
              <label key={c.id} title={c.title}><input type="checkbox" checked={!!shown[c.id]} disabled={c.id === 'name'} onChange={(e) => showCol(c.id, e.target.checked)} />{c.label}</label>
            ))}
          </fieldset>
        )) : order.filter((id) => shown[id]).map((id, i, l) => (
          <div key={id} className="sg-ord">
            <span>{COL_BY_ID[id].label}</span>
            <button disabled={i < 2} onClick={() => stepCol(id, -1)} aria-label={`Move ${COL_BY_ID[id].label} to the left`} title="To the left"><Icon name="chevron" turn="up" /></button>
            <button disabled={i < 1 || i === l.length - 1} onClick={() => stepCol(id, 1)} aria-label={`Move ${COL_BY_ID[id].label} to the right`} title="To the right"><Icon name="chevron" turn="down" /></button>
          </div>
        ))}
      </div>
      <button className="link" onClick={resetView}>Back to the standard columns and widths</button>
    </div>
  );
}
