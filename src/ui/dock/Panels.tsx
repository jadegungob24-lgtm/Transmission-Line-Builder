import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../../core/store';
import { ChecksPanel } from '../Dock';
import { Explorer } from '../explorer/Explorer';
import { HiddenNote } from '../explorer/Properties';
import { drawnTree, useLayout } from '../layout';
import { InfoPanel } from '../Panels';
import { ProfilePanel } from '../Profile';
import { QuantitiesPanel } from '../Quantities';
import { SchedulePanel } from '../schedule/SchedulePanel';
import { LeftSections } from '../Shell';
import { isShown, PANEL_IDS, PanelId } from './model';
import { hostOf } from './Slot';

// The panels themselves, each drawn once into its own element (Slot.tsx) from the first time it shows.

function ExplorerPanel() {
  const project = useStore((s) => s.projectId);
  return <><Explorer key={project} /><div className="side-foot"><LeftSections /></div></>;
}

const BODY: Record<PanelId, JSX.Element> = {
  explorer: <ExplorerPanel />, properties: <><HiddenNote /><InfoPanel /></>,
  schedule: <SchedulePanel />, quantities: <QuantitiesPanel />, profile: <ProfilePanel />, checks: <ChecksPanel />,
};

/** After the places in the tree, so an element is on the screen before its panel measures itself. */
export function PanelBodies() {
  const s = useLayout();
  const t = drawnTree(s);
  const opened = useRef(new Set<PanelId>());
  for (const id of PANEL_IDS) if (s.full === id || (isShown(t, id) && !(s.full && (t.places.bottom.on === id || t.places.top.on === id)))) opened.current.add(id);
  return <>{PANEL_IDS.map((id) => opened.current.has(id) && createPortal(BODY[id], hostOf(id), id))}</>;
}
