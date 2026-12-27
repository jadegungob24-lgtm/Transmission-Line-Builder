import { useEffect, useMemo, useRef } from 'react';
import { useStore } from '../../core/store';
import { countOpen } from '../../network/accepted';
import { useCheckList } from '../Dock';
import { Icon } from '../Icons';
import { showPanel, useLayout } from '../layout';
import { startDrag } from './drag';
import { menuUnder, openPanelMenu } from './menu';
import { PANEL_NAME, PanelId } from './model';

// The pieces of a panel's heading, the same in every place: its tabs, and the button with its menu.

/** Tabs to click, drag, or walk along with the arrow keys. */
export function PanelTabs({ tabs, on, label }: { tabs: PanelId[]; on: PanelId | null; label: string }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [on, tabs.length]);
  const reach = on ?? tabs[0];
  const key = (e: React.KeyboardEvent, i: number) => {
    const to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
    if (to == null) return;
    e.preventDefault();
    e.stopPropagation();
    list.current?.querySelectorAll<HTMLElement>('[role=tab]')[(to + tabs.length) % tabs.length]?.focus();
  };
  return (
    <div ref={list} className="ptabs" role="tablist" aria-label={label}>
      {tabs.map((id, i) => (
        <button
          key={id} role="tab" data-tab={id} aria-selected={on === id} aria-controls={on === id ? `panel-${id}` : undefined} tabIndex={id === reach ? 0 : -1} className={`dock-tab ${on === id ? 'on' : ''}`}
          onClick={() => showPanel(id)} onKeyDown={(e) => key(e, i)} onPointerDown={(e) => { e.stopPropagation(); startDrag(e, [id]); }}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); tabMenu(e, id); }}
        >
          {PANEL_NAME[id]}
          {id === 'checks' && <ChecksCount />}
        </button>
      ))}
    </div>
  );
}

/** From the menu key there is no pointer: open it under the tab. */
export function tabMenu(e: React.MouseEvent, id: PanelId) {
  if (e.clientX || e.clientY) openPanelMenu(id, { x: e.clientX, y: e.clientY });
  else menuUnder(id, e.currentTarget);
}

/** How many findings are open, beside the name Checks. */
export function ChecksCount() {
  const { checks, pending } = useCheckList();
  const accepted = useStore((s) => s.design.accepted);
  const n = useMemo(() => countOpen(checks, accepted), [checks, accepted]);
  const found = n.fail + n.warn;
  return <span className={`count ${found ? 'warn' : ''}`} title={pending ? 'Checking the changes' : `${n.fail} fail, ${n.warn} warning, ${n.none} not evaluated, ${n.pass} pass${n.accepted ? `, ${n.accepted} accepted` : ''}`}>{pending ? '…' : found}</span>;
}

export function MenuButton({ id }: { id: PanelId }) {
  const narrow = useLayout((s) => s.narrow);
  if (narrow) return null;
  return <button className="panel-menu" data-menu={id} aria-haspopup="menu" title="Move, float or hide this panel" aria-label={`Arrange ${PANEL_NAME[id]}`} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => menuUnder(id, e.currentTarget)}><Icon name="dots" /></button>;
}
