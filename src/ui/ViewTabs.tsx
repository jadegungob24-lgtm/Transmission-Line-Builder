import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { openMapView } from '../map/views';
import type { IconName } from './iconData';
import { Icon } from './Icons';
import { DockTab, MapViewId, setLayout, useLayout } from './layout';

// The view tabs under the ribbon: each one fills the workspace. Plan and 3D are the map;
// the others are the bottom panels at full size (one copy of each, see dock/Slot.tsx).
// The button at the end hides every panel, so the view has the whole work area.

const VIEWS: { id: MapViewId | DockTab; label: string; icon: IconName; title: string }[] = [
  { id: 'plan', label: 'Plan view', icon: 'plan', title: 'The map from straight above' },
  { id: '3d', label: '3D view', icon: 'view3d', title: 'The line, towers and terrain from any angle' },
  { id: 'profile', label: 'Plan and profile', icon: 'profile', title: 'Ground profile, conductor sag and clearance along a line' },
  { id: 'schedule', label: 'Tower schedule', icon: 'schedule', title: 'Every structure with its coordinates' },
  { id: 'quantities', label: 'Quantities', icon: 'quantities', title: 'Tower types, hardware, insulators and wire lengths of a line' },
  { id: 'checks', label: 'Checks', icon: 'checks', title: 'Problems found in the design' },
];

const isMap = (id: MapViewId | DockTab): id is MapViewId => id === 'plan' || id === '3d';

export function ViewTabs() {
  const full = useLayout((s) => s.full);
  const max = useLayout((s) => s.max);
  const narrow = useLayout((s) => s.narrow);
  const mapView = useLayout((s) => s.mapView);
  const active = full ?? mapView;
  // on a small screen the row scrolls: keep the open tab in sight
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [active]);
  // the line under the open tab: one mark that slides from tab to tab
  const [mark, setMark] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const see = () => { const b = list.current?.querySelector<HTMLElement>('.on'); if (b) setMark({ left: b.offsetLeft, width: b.offsetWidth }); };
    see();
    // the names change width when the font arrives
    const ro = new ResizeObserver(see);
    list.current?.querySelectorAll('.vtab').forEach((b) => ro.observe(b));
    return () => ro.disconnect();
  }, [active]);
  return (
    <nav className="vtabs" aria-label="Views">
      <div ref={list} className="vtabs-list" role="tablist" aria-label="Views">
        {VIEWS.map((v) => (
          <button
            key={v.id} role="tab" aria-selected={active === v.id} className={`vtab${active === v.id ? ' on' : ''}`} title={v.title}
            onClick={() => (isMap(v.id) ? openMapView(v.id) : setLayout({ full: v.id }))}
          >
            <span className="vtab-icon" aria-hidden><Icon name={v.icon} /></span><span className="vtab-name" data-name={v.label}>{v.label}</span>
          </button>
        ))}
        {mark && <i className="vmark" aria-hidden style={mark} />}
      </div>
      {!narrow && <button className="vtabs-max" aria-pressed={max} onClick={() => setLayout({ max: !max })} title={max ? 'Bring the panels back' : 'Maximize this view: hide the panels'} aria-label={max ? 'Bring the panels back' : 'Maximize this view'}><Icon name={max ? 'unmaximize' : 'maximize'} /></button>}
      {/* at the far end of the row: the tabs and the button beside them are the same in every view */}
      <span className="vtabs-more"><button className="vtabs-with" disabled={!full} onClick={() => { if (full) setLayout({ full: null, dock: true, dockTab: full }); }} title="Show this below the map instead"><Icon name="splitView" /> Show with map</button></span>
    </nav>
  );
}
