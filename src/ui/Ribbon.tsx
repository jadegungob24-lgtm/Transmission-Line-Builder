import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Category, defSupports, STRUCTURE_DEFS, StructureDef } from '../catalog/structures';
import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { conductorName } from '../core/criteria';
import { CRS_LIST, CrsId } from '../core/crs';
import { useStore } from '../core/store';
import type { Tool as MapTool } from '../core/types';
import { COLOUR_BY, ColourBy } from '../network/resultColours';
import { openBackup, restoreJson, runExport } from './actions';
import { setColourBy, useColourBy } from './colourBy';
import { WorkspaceTools } from './dock/Workspaces';
import { StructureIcon, Icon } from './Icons';
import { LabelsHost } from './Labels';
import { openLabels } from './labelsView';
import { openKmlImport } from './ImportDialog';
import { RibbonTab, setLayout, useLayout } from './layout';
import { isStringingActive, startStringingTool, STRINGING_TOOLS } from './stringingTools';
import { StructureListDialog } from './StructureListDialog';
import { openSurveyImport } from './SurveyImport';

// The tools, grouped by task: the tabs are in the title bar, and one tab's tools are shown
// below it, each with its name.

const TABS: { id: RibbonTab; label: string }[] = [
  { id: 'project', label: 'Project' },
  { id: 'build', label: 'Build' },
  { id: 'design', label: 'Design' },
  { id: 'view', label: 'View' },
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
        {tab === 'design' && <DesignTab />}
        {tab === 'view' && <ViewTab />}
      </div>
      {more.right && <button className="ribbon-more right-end" tabIndex={-1} aria-hidden title="More tools" onClick={() => along(1)}><Icon name="chevron" /></button>}
    </div>
  );
}

// ------------------------------------------------------------------ pieces

/** `off` = why nothing in it can be used now. */
function Group({ label, children, cat, off }: { label: string; children: React.ReactNode; cat?: string; off?: string }) {
  return (
    <div className={off ? 'rgroup off' : 'rgroup'} role="group" aria-label={label} data-cat={cat} title={off}>
      <fieldset className="rgroup-body" disabled={!!off}>{children}</fieldset>
      <div className="rgroup-label">{label}</div>
    </div>
  );
}

function Tool({ icon, label, on, danger, title, disabled, onClick }: {
  icon: React.ReactNode; label: string; on?: boolean; danger?: boolean; title?: string; disabled?: boolean; onClick: () => void;
}) {
  return (
    <button className={`rtool${on ? ' on' : ''}${danger ? ' danger' : ''}`} data-tool={label} aria-pressed={on} title={title} disabled={disabled} onClick={onClick}>
      <span className="rtool-icon">{icon}</span>
      <span className="rtool-name">{label}</span>
    </button>
  );
}

function Check({ label, v, on }: { label: string; v: boolean; on: (v: boolean) => void }) {
  return <label className="rcheck"><input type="checkbox" checked={v} onChange={(e) => on(e.target.checked)} /> {label}</label>;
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

/** One button for the kinds of structure a line can be routed with. */
function AutoRoute() {
  const kinds = STRINGING_TOOLS.filter((t) => t.tool === 'route');
  const active = useStore((s) => kinds.find((t) => isStringingActive(s.tool, s.buildDefId, t)));
  const m = useDrop();
  return (
    <>
      <button ref={m.btn} className={`rtool menu${active ? ' on' : ''}`} data-tool="Auto route" aria-haspopup="menu" aria-expanded={!!m.at} title={active ? active.name : 'Click the start and the end of a line: structures are placed along the ground and strung. Choose the type'} onClick={m.toggle}>
        <span className="rtool-icon"><StructureIcon icon="route" /></span>
        <span className="rtool-name">Auto route <Icon name="chevron" turn="down" /></span>
      </button>
      {m.at && createPortal(
        <div ref={m.box} className="rmenu panel" role="menu" aria-label="Auto route" style={{ left: m.at.x, top: m.at.y }}>
          {kinds.map((t) => (
            <button key={t.id} role="menuitem" className={active === t ? 'on' : ''} onClick={() => { m.setAt(null); startStringingTool(t); }}>
              <span className="rmenu-icon"><StructureIcon icon={t.icon} /></span>
              <span><b>{t.name.replace('Auto Route · ', '')}</b><small>{t.desc}</small></span>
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
              title={ok ? `${conductorName(design, v)} · ${VOLTAGES[v].groundWires} × OPGW / ground wire · ruling span about ${Math.round(VOLTAGES[v].maxSpan * 0.82)} m · ROW ±${VOLTAGES[v].rowHalfWidthM} m  ( [ and ] to change )` : `${def!.short} is not made for ${VOLTAGES[v].label}`}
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
      <Group label="Backup file">
        <Tool icon={<Icon name="save" />} label="Save backup" title="See what the backup holds and download the whole project as a .json file" onClick={openBackup} />
        <Tool icon={<Icon name="restore" />} label="Restore" title="Load a .json backup into this project" onClick={restoreJson} />
      </Group>
      <Group label="Import">
        <Tool icon={<Icon name="importFile" />} label="Import KMZ" title="Show a Google Earth .kmz / .kml drawing on the map" onClick={openKmlImport} />
        <Tool icon={<Icon name="survey" />} label="Survey (Excel/CSV)" title="Read a survey from an Excel or CSV file" onClick={openSurveyImport} />
        <Tool icon={<Icon name="drawing" />} label="DXF or SHP" title="Read lines, points and text from a DXF drawing or a shapefile" onClick={() => setLayout({ dialog: 'drawingImport' })} />
      </Group>
      <ExportTools />
      <Group label="Start from">
        <Tool icon={<Icon name="copy" />} label="Templates" title="Save the design basis of this project and start others from it" onClick={() => setLayout({ dialog: 'templates' })} />
      </Group>
    </>
  );
}

function DesignTab() {
  return (
    <>
      <Group label="Plan">
        <Tool icon={<Icon name="steps" />} label="Design steps" title="What is done and what is still open, from criteria to reports" onClick={() => setLayout({ dialog: 'steps' })} />
      </Group>
      <Group label="Design basis">
        <Tool icon={<Icon name="properties" />} label="Project info" title="Client, line, stage, survey and notes: the title block and reports read them" onClick={() => setLayout({ dialog: 'record' })} />
        <Tool icon={<Icon name="check" />} label="Design criteria" title="Every value the checks use, where it comes from, and whether it is confirmed" onClick={() => setLayout({ dialog: 'criteria' })} />
        <Tool icon={<Icon name="wireLibrary" />} label="Wire library" title="Conductors and OPGW with their data sheet, and which one each voltage uses" onClick={() => setLayout({ dialog: 'wires' })} />
        <Tool icon={<Icon name="clearanceTables" />} label="Clearance tables" title="NGCP and PEC clearances, right-of-way widths, and the documents they come from" onClick={() => setLayout({ clearances: true })} />
      </Group>
      <Group label="Land">
        <Tool icon={<Icon name="row" />} label="Corridor" title="Different widths of the corridor to the left and right, by stretch" onClick={() => setLayout({ dialog: 'corridor' })} />
        <Tool icon={<Icon name="landUse" />} label="Areas" title="Areas where no structure may stand, where it costs more, or where one is needed" onClick={() => setLayout({ dialog: 'areas' })} />
      </Group>
      <Group label="Issue">
        <Tool icon={<Icon name="reports" />} label="Reports" title="Design checks, crossings, and positions and heights, as PDF or Excel" onClick={() => setLayout({ dialog: 'reports' })} />
        <Tool icon={<Icon name="revisions" />} label="Revisions" title="Keep what was issued, and see what changed since" onClick={() => setLayout({ dialog: 'revisions' })} />
      </Group>
    </>
  );
}

function BuildTab() {
  const tool = useStore((s) => s.tool);
  const setTool = useStore((s) => s.setTool);
  const flip = (t: MapTool) => setTool(tool === t ? 'select' : t);
  return (
    <>
      <Group label="Edit">
        <Tool icon={<Icon name="select" />} label="Select" on={tool === 'select'} title="Select and inspect (V)" onClick={() => setTool('select')} />
        <Tool icon={<Icon name="move" />} label="Move" on={tool === 'move'} title="Move a structure (M)" onClick={() => flip('move')} />
        <Tool icon={<Icon name="trash" />} label="Delete" danger on={tool === 'bulldoze'} title="Delete structures and conductors by clicking them (X)" onClick={() => flip('bulldoze')} />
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
        {STRINGING_TOOLS.filter((t) => t.tool !== 'route').map((t) => (
          <Tool key={t.id} icon={<StructureIcon icon={t.icon} />} label={t.id === 'connect' ? 'String' : t.name} on={tool === t.tool} title={`${t.desc} (${t.key})`} onClick={() => flip(t.tool)} />
        ))}
        <AutoRoute />
      </Group>
      <Group label="Access">
        <Tool icon={<Icon name="road" />} label="Roads" on={tool === 'road'} title="Draw, edit, import and list access roads (G)" onClick={() => flip('road')} />
      </Group>
    </>
  );
}

function ViewTab() {
  const by = useColourBy((s) => s.by);
  const env = useStore((s) => s.env);
  const setEnv = useStore((s) => s.setEnv);
  const { narrow, full } = useLayout();
  /** These only change the map, which a full-size table or drawing covers. */
  const off = full ? 'This changes the map. Open Plan view or 3D view first' : undefined;
  return (
    <>
      <Group label="Base map" off={off}>
        <div className="rchecks">
          {(['satellite', 'streets', 'topo'] as const).map((b) => (
            <label key={b} className="rcheck"><input type="radio" name="basemap" checked={env.basemap === b} onChange={() => setEnv({ basemap: b })} /> {b === 'satellite' ? 'Satellite' : b === 'streets' ? 'Streets' : 'Topographic'}</label>
          ))}
        </div>
      </Group>
      <Group label="Show on the map" off={off}>
        <div className="rchecks two">
          <Check label="Place names" v={env.labels} on={(v) => setEnv({ labels: v })} />
          <Check label="Structure names" v={env.towerNames} on={(v) => setEnv({ towerNames: v })} />
          <Check label="ROW corridor" v={env.row} on={(v) => setEnv({ row: v })} />
          <Check label="Centreline" v={env.centerline} on={(v) => setEnv({ centerline: v })} />
        </div>
      </Group>
      <Group label="Colour by" off={off}>
        <div className="rchecks two" role="radiogroup" aria-label="Colour structures and spans on the map by">
          {(Object.keys(COLOUR_BY) as ColourBy[]).map((k) => (
            <label key={k} className="rcheck"><input type="radio" name="colourby" checked={by === k} onChange={() => setColourBy(k)} /> {COLOUR_BY[k]}</label>
          ))}
        </div>
      </Group>
      <Group label="Labels">
        <Tool icon={<Icon name="labels" />} label="Labels" title="What the labels of structures and spans show, how they look, and the plan symbols" onClick={openLabels} />
      </Group>
      {!narrow && <Group label="Workspace"><WorkspaceTools /></Group>}
    </>
  );
}

/** The files that go out, and the coordinates they are in. */
function ExportTools() {
  const crs = useStore((s) => s.crs);
  const none = useStore((s) => !Object.keys(s.structures).length);
  const noLine = useStore((s) => !Object.keys(s.spans).length);
  const [busy, setBusy] = useState('');
  const [details, setDetails] = useState(false);
  const go = async (k: 'xlsx' | 'kmz' | 'dwg' | 'list') => { setBusy(k); await runExport(k); setBusy(''); };
  return (
    <>
      <Group label="Export" off={none ? 'Add structures first; then export them from here' : undefined}>
        <Tool icon={busy === 'xlsx' ? <Icon name="loading" className="spin" /> : <Icon name="excel" />} label={busy === 'xlsx' ? 'Exporting…' : 'Tower schedule'} disabled={none || !!busy} title="Tower schedule with formulas, as an Excel workbook (.xlsx)" onClick={() => go('xlsx')} />
        <Tool icon={busy === 'kmz' ? <Icon name="loading" className="spin" /> : <Icon name="googleEarth" />} label={busy === 'kmz' ? 'Exporting…' : 'Google Earth'} disabled={none || !!busy} title="Structures, lines and ROW corridors (.kmz)" onClick={() => go('kmz')} />
        <Tool icon={busy === 'dwg' ? <Icon name="loading" className="spin" /> : <Icon name="autocad" />} label={busy === 'dwg' ? 'Exporting…' : 'AutoCAD'} disabled={none || !!busy} title="Structures, lines and ROW corridors in PRS92 / PTM (.dwg)" onClick={() => go('dwg')} />
        <Tool icon={busy === 'list' ? <Icon name="loading" className="spin" /> : <Icon name="structureList" />} label={busy === 'list' ? 'Exporting…' : 'Structure list'} disabled={noLine || !!busy} title="Stations, spans, angles, coordinates and hardware of every line (.xlsx)" onClick={() => go('list')} />
        <Tool icon={<Icon name="properties" />} label="List details" disabled={noLine} title="Enter extensions, soil class, remarks and hardware for the structure list" onClick={() => setDetails(true)} />
      </Group>
      <Group label="Coordinate system">
        <CrsSelect value={crs} />
      </Group>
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
