import { Icon } from '../Icons';
import { PANEL_NAME, SIDES } from './model';
import { useDrag } from './drag';
import { SIDE_ICON } from './menu';

/** What shows while a panel is dragged: the places it can dock, and the one it would land in. */
export function DragLayer() {
  const { drag, said } = useDrag();
  const c = drag && document.querySelector('.centre')?.getBoundingClientRect();
  const t = drag?.target;
  const px = (r: { x: number; y: number; w: number; h: number }) => ({ left: r.x, top: r.y, width: r.w, height: r.h });
  return (
    <>
      <p className="unseen" role="status">{said}</p>
      {drag && (
        <div className="drag-layer" aria-hidden>
          {c && SIDES.map((s) => (
            <i key={s} className={`dz-mark${t?.to === s ? ' on' : ''}`} style={{
              left: s === 'left' ? c.left + 10 : s === 'right' ? c.right - 44 : (c.left + c.right) / 2 - 17, top: s === 'top' ? c.top + 10 : s === 'bottom' ? c.bottom - 44 : (c.top + c.bottom) / 2 - 17,
            }}><Icon name={SIDE_ICON[s]} /></i>
          ))}
          {t && <div className={`dz${'line' in t && t.line ? ' tabs' : ''}`} style={px(t.box)}><span>{t.label}</span></div>}
          {t?.line && <div className="dz-line" style={px(t.line)} />}
          {!drag.window && <div className="dz-name" style={{ left: drag.at.x + 14, top: drag.at.y + 12 }}>{drag.ids.map((id) => PANEL_NAME[id]).join(', ')}</div>}
        </div>
      )}
    </>
  );
}
