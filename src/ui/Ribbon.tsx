import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Category, defSupports, STRUCTURE_DEFS, StructureDef } from '../catalog/structures';
import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { conductorName } from '../core/criteria';
import { CRS_LIST, CrsId } from '../core/crs';
import { ROAD_CLASSES, ROAD_STYLE } from '../core/roads';
import { useStore } from '../core/store';
import { COLOUR_BY, ColourBy } from '../network/resultColours';
import { flyHome } from '../map/navigation';
import { runtime } from '../map/runtime';
import { setView } from '../map/views';
import { clearMap, openBackup, restoreJson, runExport } from './actions';
import { setColourBy, useColourBy } from './colourBy';
import { WorkspaceTools } from './dock/Workspaces';
import { StructureIcon, Icon } from './Icons';
import { LabelsHost } from './Labels';
import { openLabels } from './labelsView';
import { openKmlImport } from './ImportDialog';
import { isDark, RibbonTab, setLayout, showMap, useLayout } from './layout';
import { isStringingActive, startStringingTool, STRINGING_TOOLS } from './stringingTools';
import { StructureListDialog } from './StructureListDialog';
import { openSurveyImport } from './SurveyImport';

// The tools, grouped by task: the tabs are in the title bar, and one tab's tools are shown
// below it, each with its name.

const TABS: { id: RibbonTab; label: string }[] = [
  { id: 'project', label: 'Project' },
  { id: 'build', label: 'Build' },
  { id: 'stringing', label: 'Stringing' },
  { id: 'roads', label: 'Access roads' },
  { id: 'measure', label: 'Measure and draw' },
  { id: 'view', label: 'View' },
  { id: 'export', label: 'Export' },
];

const VOLT_ORDER: VoltageId[] = ['v13', 'v34', 'v69', 'v115', 'v138', 'v230', 'v350', 'v500'];

export function RibbonTabs() {
  const tab = useLayout((s) => s.tab);
  const tools = useLayout((s) => s.tools);
  /** When a click brought the tools back, so its double-click does not hide them again. */
  const shownAt = useRef(0);
  const step = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const i = (TABS.findIndex((t) => t.id === tab) + d + TABS.length) % TABS.length;
    setLayout({ tab: TABS[i].id });
    document.getElementById(`rtab-${TABS[i].id}`)?.focus();
  };
  return (
    <>
      <div className="rtabs" role="tablist" aria-label="Tools" onKeyDown={step}
        onDoubleClick={(e) => { if ((e.target as Element).closest('.rtab') && e.timeStamp - shownAt.current > 600) setLayout({ tools: !tools }); }}>
        {TABS.map((t) => (
          <button
            key={t.id} id={`rtab-${t.id}`} role="tab" aria-selected={tab === t.id} aria-controls="ribbon" tabIndex={tab === t.id ? 0 : -1}
            className={`rtab ${tab === t.id ? 'on' : ''}`} title={tools ? 'Double-click to hide the tools' : 'Click to show the tools'}
            onClick={(e) => { if (!tools) shownAt.current = e.timeStamp; setLayout({ tab: t.id, tools: true }); }}
          >{t.label}</button>
        ))}
      </div>
      <LabelsHost />
    </>
  );
}

export function Ribbon() {
  const tab = useLayout((s) => s.tab);
  const tools = useLayout((s) => s.tools);
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  // on a small window the row is longer than the window: a button at that end moves it along
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const see = () => {
      const next = { left: el.scrollLeft > 2, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 };
      setMore((m) => (m.left === next.left && m.right === next.right ? m : next));
    };
    const wheel = (e: WheelEvent) => { if (!e.deltaX && el.scrollWidth > el.clientWidth) { el.scrollLeft += e.deltaY; e.preventDefault(); } };
    el.scrollLeft = 0;
    see();
    const ro = new ResizeObserver(see);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    el.addEventListener('scroll', see);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { ro.disconnect(); el.removeEventListener('scroll', see); el.removeEventListener('wheel', wheel); };
  }, [tab, tools]);
  const along = (d: number) => row.current?.scrollBy({ left: d * row.current.clientWidth * 0.7, behavior: 'smooth' });
  if (!tools) return null;
  return (
    <div className="ribbon-row">
      {more.left && <button className="ribbon-more left-end" tabIndex={-1} aria-hidden title="More tools" onClick={() => along(-1)}><Icon name="chevron" turn="left" /></button>}
      <div ref={row} className="ribbon" id="ribbon" role="tabpanel" aria-labelledby={`rtab-${tab}`}>
        {tab === 'project' && <ProjectTab />}
        {tab === 'build' && <BuildTab />}
        {tab === 'stringing' && <StringingTab />}
        {tab === 'roads' && <RoadsTab />}
        {tab === 'measure' && <MeasureTab />}
        {tab === 'view' && <ViewTab />}
        {tab === 'export' && <ExportTab />}
      </div>
      {more.right && <button className="ribbon-more right-end" tabIndex={-1} aria-hidden title="More tools" onClick={() => along(1)}><Icon name="chevron" /></button>}
    </div>
  );
}

// ------------------------------------------------------------------ pieces

function Group({ label, children, cat }: { label: string; children: React.ReactNode; cat?: string }) {
  return (
    <div className="rgroup" role="group" aria-label={label} data-cat={cat}>
      <div className="rgroup-body">{children}</div>
      <div className="rgroup-label">{label}</div>
    </div>
  );
}

function Tool({ icon, label, on, danger, title, disabled, onClick }: {
  icon: React.ReactNode; label: string; on?: boolean; danger?: boolean; title?: string; disabled?: boolean; onClick: () => void;
}) {
  return (
    <button className={`rtool${on ? ' on' : ''}${danger ? ' danger' : ''}`} aria-pressed={on} title={title} disabled={disabled} onClick={onClick}>
      <span className="rtool-icon">{icon}</span>
      <span className="rtool-name">{label}</span>
    </button>
  );
}

function Check({ label, v, on, onHide }: { label: string; v: boolean; on?: (v: boolean) => void; onHide?: () => void }) {
  return <label className="rcheck"><input type="checkbox" checked={v} onChange={(e) => (on ? on(e.target.checked) : onHide?.())} /> {label}</label>;
}

/** Something that opens below its button, outside the ribbon's scroll area. */
function useDrop() {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!at) return;
    box.current?.querySelector('button')?.focus();
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setAt(null); };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      setAt(null);
      btn.current?.focus();
    };
    const shut = () => setAt(null);
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc, true);
    window.addEventListener('resize', shut);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc, true);
      window.removeEventListener('resize', shut);
    };
  }, [at]);
  const toggle = () => {
    if (at) return setAt(null);
    const r = btn.current!.getBoundingClientRect();
    setAt({ x: Math.max(6, Math.min(r.left, window.innerWidth - 336)), y: r.bottom + 4 });
  };
  return { at, setAt, btn, box, toggle };
}

const voltsOf = (d: StructureDef) => (d.voltages === 'any' ? 'All voltages' : d.voltages.map((v) => VOLTAGES[v].label).join(' · '));
const factsOf = (d: StructureDef) => [
  voltsOf(d),
  d.areaHa != null && d.footprint ? `${d.areaHa.toFixed(1)} ha (${d.footprint[0]}×${d.footprint[1]} m)` : '',
  d.capacityMW ? `${d.capacityMW} MW` : '',
  d.loadMW ? `${d.loadMW} MW load` : '',
  d.maxAngle != null ? `max angle ${d.maxAngle}°` : '',
].filter(Boolean).join(' · ');

function pickDef(d: StructureDef) {
  const s = useStore.getState();
  const on = s.tool === 'build' && s.buildDefId === d.id;
  s.setTool(on ? 'select' : 'build', on ? null : d.id);
  if (!on && d.nominalVoltage) s.setVoltage(d.nominalVoltage);
}

/** Hover / focus description of a structure type. */
function Tip({ d, at }: { d: StructureDef; at: { x: number; y: number } }) {
  return createPortal(
    <div className="rtip panel" style={{ left: Math.min(at.x, window.innerWidth - 336), top: at.y }}>
      <b>{d.name}</b>
      <p>{d.description}</p>
      <p className="muted">{factsOf(d)}</p>
    </div>, document.body,
  );
}

const SHORT: Record<string, string> = {
  'dc-suspension': 'DC susp.', 'sc-suspension': 'SC susp.', 'dc-deadend': 'DC dead-end', 'sc-deadend': 'SC dead-end',
};

function DefTool({ d }: { d: StructureDef }) {
  const on = useStore((s) => s.tool === 'build' && s.buildDefId === d.id);
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  const wait = useRef(0);
  const hide = () => { window.clearTimeout(wait.current); setTip(null); };
  useEffect(() => () => window.clearTimeout(wait.current), []);
  const show = (e: React.SyntheticEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    hide();
    wait.current = window.setTimeout(() => setTip({ x: r.left, y: r.bottom + 7 }), 350);
  };
  return (
    <span className="rtool-wrap" onMouseEnter={show} onMouseLeave={hide} onFocus={(e) => { if (e.target.matches(':focus-visible')) show(e); }} onBlur={hide}>
      <Tool icon={<StructureIcon icon={d.icon} />} label={SHORT[d.id] ?? d.short} on={on} onClick={() => { hide(); pickDef(d); }} />
      {tip && <Tip d={d} at={tip} />}
    </span>
  );
}

/** A ribbon button holding several structure types. */
function DefMenu({ cat, label, icon }: { cat: Category; label: string; icon: string }) {
  const defs = STRUCTURE_DEFS.filter((d) => d.category === cat && !d.hidden);
  const active = useStore((s) => (s.tool === 'build' ? defs.find((d) => d.id === s.buildDefId) : undefined));
  const m = useDrop();
  return (
    <>
      <button ref={m.btn} data-cat={cat} className={`rtool menu${active ? ' on' : ''}`} aria-haspopup="menu" aria-expanded={!!m.at} title={active ? active.name : `Choose from ${defs.length} types`} onClick={m.toggle}>
        <span className="rtool-icon"><StructureIcon icon={active?.icon ?? icon} /></span>
        <span className="rtool-name">{active?.short ?? label} <Icon name="chevron" turn="down" /></span>
      </button>
      {m.at && createPortal(
        <div ref={m.box} className="rmenu panel" role="menu" style={{ left: m.at.x, top: m.at.y }}>
          {defs.map((d) => (
            <button key={d.id} role="menuitem" className={active?.id === d.id ? 'on' : ''} onClick={() => { pickDef(d); m.setAt(null); }}>
              <span className="rmenu-icon"><StructureIcon icon={d.icon} /></span>
              <span><b>{d.name}</b><small>{factsOf(d)}</small></span>
            </button>
          ))}
        </div>, document.body,
      )}
    </>
  );
}

function Voltages() {
  const voltage = useStore((s) => s.voltage);
  const buildDefId = useStore((s) => s.buildDefId);
  const design = useStore((s) => s.design);
  const def = buildDefId ? STRUCTURE_DEFS.find((d) => d.id === buildDefId) : null;
  return (
    <Group label="Voltage">
      <div className="rvolts">
        {VOLT_ORDER.map((v) => {
          const ok = !def || defSupports(def, v);
          return (
            <button
              key={v} className={`rvolt ${voltage === v ? 'on' : ''}`} style={{ ['--vc' as string]: VOLTAGES[v].color }}
              aria-pressed={voltage === v} disabled={!ok} onClick={() => useStore.getState().setVoltage(v)}
              title={ok ? `${conductorName(design, v)} · ROW ±${VOLTAGES[v].rowHalfWidthM} m  ( [ and ] to change )` : `${def!.short} is not made for ${VOLTAGES[v].label}`}
            >{VOLTAGES[v].label}</button>
          );
        })}
      </div>
    </Group>
  );
}

// ------------------------------------------------------------------ tabs

function ProjectTab() {
  return (
    <>
      <Group label="Project">
        <Tool icon={<Icon name="folderOpen" />} label="New or open" title="Create, open, rename or delete a project" onClick={() => document.querySelector<HTMLButtonElement>('.proj-btn')?.click()} />
        <Tool icon={<Icon name="trash" />} label="Clear map" danger title="Remove every structure and line" onClick={clearMap} />
      </Group>
      <Group label="Backup file">
        <Tool icon={<Icon name="save" />} label="Save backup" title="See what the backup holds and download the whole project as a .json file" onClick={openBackup} />
        <Tool icon={<Icon name="restore" />} label="Restore" title="Load a .json backup into this project" onClick={restoreJson} />
      </Group>
      <Group label="Import">
        <Tool icon={<Icon name="importFile" />} label="Import KMZ" title="Show a Google Earth .kmz / .kml drawing on the map" onClick={openKmlImport} />
        <Tool icon={<Icon name="survey" />} label="Survey (Excel/CSV)" title="Read a survey from an Excel or CSV file" onClick={openSurveyImport} />
        <Tool icon={<Icon name="drawing" />} label="DXF or SHP" title="Read lines, points and text from a DXF drawing or a shapefile" onClick={() => setLayout({ dialog: 'drawingImport' })} />
      </Group>
      <Group label="Design basis">
        <Tool icon={<Icon name="properties" />} label="Project info" title="Client, line, stage, survey and notes: the title block and reports read them" onClick={() => setLayout({ dialog: 'record' })} />
        <Tool icon={<Icon name="check" />} label="Design criteria" title="Every value the checks use, where it comes from, and whether it is confirmed" onClick={() => setLayout({ dialog: 'criteria' })} />
        <Tool icon={<Icon name="string" />} label="Wire library" title="Conductors and OPGW with their data sheet, and which one each voltage uses" onClick={() => setLayout({ dialog: 'wires' })} />
        <Tool icon={<Icon name="copy" />} label="Templates" title="Save the design basis of this project and start others from it" onClick={() => setLayout({ dialog: 'templates' })} />
      </Group>
      <Group label="Review">
        <Tool icon={<Icon name="checks" />} label="Design steps" title="What is done and what is still open, from criteria to reports" onClick={() => setLayout({ dialog: 'steps' })} />
        <Tool icon={<Icon name="several" />} label="Revisions" title="Keep what was issued, and see what changed since" onClick={() => setLayout({ dialog: 'revisions' })} />
        <Tool icon={<Icon name="structureList" />} label="Reports" title="Design checks, crossings, and positions and heights, as PDF or Excel" onClick={() => setLayout({ dialog: 'reports' })} />
      </Group>
      <Group label="Reference">
        <Tool icon={<Icon name="clearanceTables" />} label="Clearance tables" title="NGCP and PEC clearances, right-of-way widths, and the documents they come from" onClick={() => setLayout({ clearances: true })} />
      </Group>
      <Group label="App">
        <Tool icon={<Icon name="settings" />} label="Settings" onClick={() => setLayout({ settings: true })} />
        <Tool icon={<Icon name="help" />} label="Help" title="How to start, with every keyboard and mouse control" onClick={() => useStore.getState().set({ showWelcome: true })} />
      </Group>
      <p className="rnote">This project saves itself in this browser. A backup file has everything in it, drawings and ruler lines too: keep a copy elsewhere, or open it on another computer with Restore.</p>
    </>
  );
}

function BuildTab() {
  const tool = useStore((s) => s.tool);
  const setTool = useStore((s) => s.setTool);
  const flip = (t: 'move' | 'bulldoze') => setTool(tool === t ? 'select' : t);
  return (
    <>
      <Group label="Edit">
        <Tool icon={<Icon name="select" />} label="Select" on={tool === 'select'} title="Select and inspect (V)" onClick={() => setTool('select')} />
        <Tool icon={<Icon name="move" />} label="Move" on={tool === 'move'} title="Move a structure (M)" onClick={() => flip('move')} />
        <Tool icon={<Icon name="demolish" />} label="Demolish" danger on={tool === 'bulldoze'} title="Remove structures and conductors (X)" onClick={() => flip('bulldoze')} />
      </Group>
      <Group label="Transmission towers" cat="tower">
        {STRUCTURE_DEFS.filter((d) => d.category === 'tower' && !d.hidden).map((d) => <DefTool key={d.id} d={d} />)}
      </Group>
      <Group label="Other structures">
        <DefMenu cat="pole" label="Poles" icon="pole" />
        <DefMenu cat="substation" label="Substation" icon="substation" />
        <DefMenu cat="other" label="Plant" icon="plant" />
      </Group>
      <Voltages />
      <Group label="Line">
        {STRINGING_TOOLS.filter((t) => t.id === 'connect' || t.id === 'route-dc').map((t) => (
          <Tool key={t.id} icon={<StructureIcon icon={t.icon} />} label={t.id === 'connect' ? 'String' : 'Auto route'} title={`${t.name}${t.key ? ` (${t.key})` : ''}. ${t.desc}`} onClick={() => startStringingTool(t)} />
        ))}
      </Group>
      <Group label="Land">
        <Tool icon={<Icon name="row" />} label="Corridor" title="Different widths of the corridor to the left and right, by stretch" onClick={() => setLayout({ dialog: 'corridor' })} />
        <Tool icon={<Icon name="landUse" />} label="Areas" title="Areas where no structure may stand, where it costs more, or where one is needed" onClick={() => setLayout({ dialog: 'areas' })} />
      </Group>
    </>
  );
}

function StringingTab() {
  const tool = useStore((s) => s.tool);
  const buildDefId = useStore((s) => s.buildDefId);
  const voltage = useStore((s) => s.voltage);
  const autoConnect = useStore((s) => s.autoConnect);
  const autoOrient = useStore((s) => s.autoOrient);
  const set = useStore((s) => s.set);
  const design = useStore((s) => s.design);
  const V = VOLTAGES[voltage];
  const btn = (t: (typeof STRINGING_TOOLS)[number], label: string) => {
    const on = isStringingActive(tool, buildDefId, t);
    return (
      <Tool
        key={t.id} icon={<StructureIcon icon={t.icon} />} label={label} on={on}
        title={`${t.desc}${t.key ? ` (${t.key})` : ''}`} onClick={() => (on ? useStore.getState().setTool('select') : startStringingTool(t))}
      />
    );
  };
  const [c, u, ...routes] = STRINGING_TOOLS;
  return (
    <>
      <Group label="Conductors">{btn(c, 'String')}{btn(u, 'Unstring')}</Group>
      <Group label="Auto route: click the start, then the end">
        {routes.map((t) => btn(t, t.name.replace('Auto Route · ', '')))}
      </Group>
      <Voltages />
      <Group label="While placing">
        <div className="rchecks">
          <Check label="Connect to the last tower" v={autoConnect} on={(v) => set({ autoConnect: v })} />
          <Check label="Turn crossarms to the line" v={autoOrient} on={(v) => set({ autoOrient: v })} />
        </div>
      </Group>
      <Group label={`${V.label} conductor`}>
        <div className="rspec">
          <span>{conductorName(design, voltage)}</span>
          <span>{V.groundWires} × OPGW / ground wire</span>
          <span>Ruling span about {Math.round(V.maxSpan * 0.82)} m · ROW {V.rowHalfWidthM * 2} m</span>
        </div>
      </Group>
    </>
  );
}

function RoadsTab() {
  const tool = useStore((s) => s.tool);
  const vis = useStore((s) => s.roadVis);
  return (
    <>
      <Group label="Access roads">
        <Tool icon={<Icon name="road" />} label="Draw and edit" on={tool === 'road'} title="Draw, edit, import and list access roads (G)" onClick={() => useStore.getState().setTool(tool === 'road' ? 'select' : 'road')} />
      </Group>
      <Group label="Show on the map">
        <div className="rchecks">
          {ROAD_CLASSES.map((c) => <Check key={c} label={ROAD_STYLE[c].plural} v={vis[c]} on={(v) => useStore.getState().setRoadVis(c, v)} />)}
        </div>
      </Group>
      <p className="rnote">Turn on Draw and edit to add roads by clicking on the map, import them from a KMZ or KML file, or change the ones in the list.</p>
    </>
  );
}

function MeasureTab() {
  const tool = useStore((s) => s.tool);
  const flip = (t: 'ruler' | 'draw') => useStore.getState().setTool(tool === t ? 'select' : t);
  return (
    <>
      <Group label="Measure">
        <Tool icon={<Icon name="ruler" />} label="Ruler" on={tool === 'ruler'} title="Measure distances (L)" onClick={() => flip('ruler')} />
      </Group>
      <Group label="Draw">
        <Tool icon={<Icon name="draw" />} label="Shapes" on={tool === 'draw'} title="Draw lines, areas, rectangles and circles (P)" onClick={() => flip('draw')} />
      </Group>
      <p className="rnote">Drawn shapes are kept with the project and listed in the Project Explorer.</p>
    </>
  );
}

function ViewTab() {
  const by = useColourBy((s) => s.by);
  const env = useStore((s) => s.env);
  const setEnv = useStore((s) => s.setEnv);
  const theme = useLayout((s) => s.theme);
  const { left, right, dock, max, places, narrow } = useLayout();
  return (
    <>
      <Group label="Camera">
        <Tool icon={<Icon name="plan" />} label="Top" title="Look straight down (1)" onClick={() => setView('top')} />
        <Tool icon={<Icon name="view3d" />} label="3D" title="Oblique 3D view (2)" onClick={() => setView('iso')} />
        <Tool icon={<Icon name="groundView" />} label="Ground" title="Ground-level view (3)" onClick={() => setView('ground')} />
        <Tool icon={<Icon name="fit" />} label="Fit line" title="Fit the whole network in view" onClick={() => { showMap(); runtime.nav?.forgetReturn(); if (runtime.map) flyHome(runtime.map); }} />
      </Group>
      <Group label="Base map">
        <div className="rchecks">
          {(['satellite', 'streets', 'topo'] as const).map((b) => (
            <label key={b} className="rcheck"><input type="radio" name="basemap" checked={env.basemap === b} onChange={() => setEnv({ basemap: b })} /> {b === 'satellite' ? 'Satellite' : b === 'streets' ? 'Streets' : 'Topographic'}</label>
          ))}
        </div>
      </Group>
      <Group label="Show">
        <div className="rchecks two">
          <Check label="Place labels" v={env.labels} on={(v) => setEnv({ labels: v })} />
          <Check label="Tower names" v={env.towerNames} on={(v) => setEnv({ towerNames: v })} />
          <Check label="Clouds" v={env.clouds} on={(v) => setEnv({ clouds: v })} />
          <Check label="ROW corridor" v={env.row} on={(v) => setEnv({ row: v })} />
          <Check label="Centreline" v={env.centerline} on={(v) => setEnv({ centerline: v })} />
          <Check label="Rain and storm" v={env.rain} on={(v) => setEnv({ rain: v })} />
        </div>
      </Group>
      <Group label="Colour by">
        <div className="rchecks two" role="radiogroup" aria-label="Colour structures and spans on the map by">
          {(Object.keys(COLOUR_BY) as ColourBy[]).map((k) => (
            <label key={k} className="rcheck"><input type="radio" name="colourby" checked={by === k} onChange={() => setColourBy(k)} /> {COLOUR_BY[k]}</label>
          ))}
        </div>
      </Group>
      <Group label="Labels">
        <Tool icon={<Icon name="labels" />} label="Labels" title="What the labels of structures and spans show, how they look, and the plan symbols" onClick={openLabels} />
      </Group>
      <Group label="Terrain height">
        <div className="rslide">
          <b>×{env.exaggeration.toFixed(1)}</b>
          <input type="range" aria-label="Terrain exaggeration" min={1} max={3} step={0.5} value={env.exaggeration} onChange={(e) => setEnv({ exaggeration: parseFloat(e.target.value) })} />
          <span className="muted">Display only</span>
        </div>
      </Group>
      <Group label="Panels">
        <div className="rchecks two">
          <Check label="Project Explorer" v={left && !max} on={(v) => setLayout({ left: v })} />
          <Check label="Properties" v={right && !max} on={(v) => setLayout({ right: v })} />
          {(narrow || places.bottom.tabs.length > 0) && <Check label="Bottom panel" v={dock && !max} on={(v) => setLayout({ dock: v, full: null })} />}
          <Check label="Tools row" v onHide={() => { setLayout({ tools: false }); document.getElementById('rtab-view')?.focus(); }} />
        </div>
      </Group>
      {!narrow && <Group label="Workspace"><WorkspaceTools /></Group>}
      <Group label="Theme">
        <Tool icon={<Icon name="sun" />} label="Light" on={!isDark(theme)} onClick={() => setLayout({ theme: 'light' })} />
        <Tool icon={<Icon name="moon" />} label="Dark" on={isDark(theme)} onClick={() => setLayout({ theme: 'dark' })} />
      </Group>
    </>
  );
}

function ExportTab() {
  const crs = useStore((s) => s.crs);
  const none = useStore((s) => !Object.keys(s.structures).length);
  const noLine = useStore((s) => !Object.keys(s.spans).length);
  const [busy, setBusy] = useState('');
  const [details, setDetails] = useState(false);
  const go = async (k: 'xlsx' | 'kmz' | 'dwg' | 'list') => { setBusy(k); await runExport(k); setBusy(''); };
  return (
    <>
      <Group label="Export this project">
        <Tool icon={busy === 'xlsx' ? <Icon name="loading" className="spin" /> : <Icon name="excel" />} label={busy === 'xlsx' ? 'Exporting…' : 'Excel'} disabled={none || !!busy} title="Tower schedule as an Excel workbook (.xlsx)" onClick={() => go('xlsx')} />
        <Tool icon={busy === 'kmz' ? <Icon name="loading" className="spin" /> : <Icon name="googleEarth" />} label={busy === 'kmz' ? 'Exporting…' : 'Google Earth'} disabled={none || !!busy} title="Structures, lines and ROW corridors (.kmz)" onClick={() => go('kmz')} />
        <Tool icon={busy === 'dwg' ? <Icon name="loading" className="spin" /> : <Icon name="autocad" />} label={busy === 'dwg' ? 'Exporting…' : 'AutoCAD'} disabled={none || !!busy} title="Structures, lines and ROW corridors in PRS92 / PTM (.dwg)" onClick={() => go('dwg')} />
      </Group>
      <Group label="Structure list">
        <Tool icon={busy === 'list' ? <Icon name="loading" className="spin" /> : <Icon name="structureList" />} label={busy === 'list' ? 'Exporting…' : 'Structure list (Excel)'} disabled={noLine || !!busy} title="Stations, spans, angles, coordinates and hardware of every line (.xlsx)" onClick={() => go('list')} />
        <Tool icon={<Icon name="properties" />} label="List details" disabled={noLine} title="Enter extensions, soil class, remarks and hardware for the structure list" onClick={() => setDetails(true)} />
      </Group>
      <Group label="Coordinate system">
        <CrsSelect value={crs} />
      </Group>
      <p className="rnote">{none ? 'Add structures first; then export them from here.' : 'Ground elevations are checked before each export.'}</p>
      {details && createPortal(<StructureListDialog onClose={() => setDetails(false)} />, document.body)}
    </>
  );
}

export function CrsSelect({ value, onChange }: { value: CrsId; onChange?: () => void }) {
  return (
    <select className="crs-select" aria-label="Coordinate system" value={value} title="Coordinate system and zone for Easting / Northing. Changing it re-projects every structure (their positions on the map do not change) and is used by the exports."
      onChange={(e) => { onChange?.(); useStore.getState().setCrs(e.target.value as CrsId); }}>
      {['PRS92', 'Luzon 1911', 'WGS 84'].map((g) => (
        <optgroup key={g} label={g}>
          {CRS_LIST.filter((c) => c.group === g).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

/** F1–F4: jump to a structure group (towers, poles, substations, plants). */
export function openCategory(i: number) {
  setLayout({ tab: 'build', tools: true });
  window.setTimeout(() => {
    const cat = ['tower', 'pole', 'substation', 'other'][i];
    const b = document.querySelector<HTMLButtonElement>(cat === 'tower' ? '[data-cat=tower] button' : `button[data-cat=${cat}]`);
    b?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    b?.focus();
    if (cat !== 'tower' && b?.getAttribute('aria-expanded') === 'false') b.click();
  }, 0);
}
