import { useEffect, useRef } from 'react';
import { openMapView } from '../map/views';
import { ToolIcon } from './Icons';
import { DockTab, MapViewId, setLayout, useLayout } from './layout';

// The view tabs under the ribbon: each one fills the workspace. Plan and 3D are the map;
// the others are the bottom panels at full size (one copy of each, see Dock.tsx).

const VIEWS: { id: MapViewId | DockTab; label: string; icon: string; title: string }[] = [
  { id: 'plan', label: 'Plan view', icon: 'top', title: 'The map from straight above' },
  { id: '3d', label: '3D view', icon: 'iso', title: 'The line, towers and terrain from any angle' },
  { id: 'profile', label: 'Plan and profile', icon: 'stringing', title: 'Ground profile, conductor sag and clearance along a line' },
  { id: 'schedule', label: 'Tower schedule', icon: 'table', title: 'Every structure with its coordinates' },
  { id: 'checks', label: 'Checks', icon: 'check', title: 'Problems found in the design' },
];

const isMap = (id: MapViewId | DockTab): id is MapViewId => id === 'plan' || id === '3d';

export function ViewTabs() {
  const full = useLayout((s) => s.full);
  const mapView = useLayout((s) => s.mapView);
  const active = full ?? mapView;
  // on a small screen the row scrolls: keep the open tab in sight
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [active]);
  return (
    <nav className="vtabs" aria-label="Views">
      <div ref={list} className="vtabs-list" role="tablist" aria-label="Views">
        {VIEWS.map((v) => (
          <button
            key={v.id} role="tab" aria-selected={active === v.id} className={`vtab${active === v.id ? ' on' : ''}`} title={v.title}
            onClick={() => (isMap(v.id) ? openMapView(v.id) : setLayout({ full: v.id }))}
          >
            <span className="vtab-icon" aria-hidden><ToolIcon name={v.icon} /></span>{v.label}
          </button>
        ))}
      </div>
      {full && <button className="vtabs-with" onClick={() => setLayout({ full: null, dock: true, dockTab: full })} title="Show this below the map instead">Show with map</button>}
    </nav>
  );
}
