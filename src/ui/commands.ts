import { DEF_BY_ID, defSupports, STRUCTURE_DEFS } from '../catalog/structures';
import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { ROAD_CLASSES, ROAD_STYLE } from '../core/roads';
import { redo, undo, useStore } from '../core/store';
import { flyHome, northUp, resetView } from '../map/navigation';
import { runtime } from '../map/runtime';
import { openMapView, setView } from '../map/views';
import { COLOUR_BY, ColourBy } from '../network/resultColours';
import { clearMap, openBackup, restoreJson, runExport } from './actions';
import { setColourBy } from './colourBy';
import { PANEL_NAME } from './dock/model';
import type { Findable } from './findCommands';
import type { IconName } from './iconData';
import { structureIcon } from './Icons';
import { openKmlImport } from './ImportDialog';
import { openCriteria } from './openCriteria';
import { openLabels } from './labelsView';
import { DockTab, isDark, ProjectDialog, setLayout, showMap, showPanel, splitView, useLayout } from './layout';
import { SETS } from './schedule/columns';
import { applySet } from './schedule/view';
import { startStringingTool, STRINGING_TOOLS } from './stringingTools';
import { openSurveyImport } from './SurveyImport';

// Every tool of the app as one list, for the search box. Each does what its button does, and `where` says
// where that button is. A tool that gets a button gets a line here: tests/commands.test.mjs checks it.

export interface Command extends Findable {
  icon: IconName;
  key?: string;
  /** A switch that is on or off now. */
  on?: boolean;
  run: () => void;
}

const dialog = (id: ProjectDialog) => () => setLayout({ dialog: id });
const full = (id: DockTab) => () => setLayout({ full: id });

export function commands(): Command[] {
  const s = useStore.getState();
  const l = useLayout.getState();
  const { env, setEnv, setTool } = s;
  const flip = (key: 'labels' | 'towerNames' | 'row' | 'centerline' | 'clouds' | 'rain') => ({ on: env[key], run: () => setEnv({ [key]: !env[key] }) });
  return [
    // project
    { icon: 'save', label: 'Save backup', where: 'Project tab', words: 'json file download copy network', run: openBackup },
    { icon: 'restore', label: 'Restore', where: 'Project tab', words: 'backup json file load open', run: restoreJson },
    { icon: 'importFile', label: 'KMZ or KML', where: 'Project tab', words: 'import google earth drawing access roads', run: openKmlImport },
    { icon: 'survey', label: 'Survey (Excel/CSV)', where: 'Project tab', words: 'import ground points', run: openSurveyImport },
    { icon: 'drawing', label: 'DXF or SHP', where: 'Project tab', words: 'import autocad drawing shapefile', run: dialog('drawingImport') },
    { icon: 'properties', label: 'Project info', where: 'Design tab', words: 'information client title block', run: dialog('record') },
    { icon: 'check', label: 'Design criteria', where: 'Design tab', words: 'ground clearance limits standard weather cases gaps distance other lines basis sag constants circuits land use', run: dialog('criteria') },
    { icon: 'suspension', label: 'Tower types', where: 'Design tab, Design criteria', words: 'weight span wind angle limits uplift', run: () => openCriteria('towers') },
    { icon: 'wireLibrary', label: 'Wire library', where: 'Design tab', words: 'conductor opgw ground cable data', run: dialog('wires') },
    { icon: 'copy', label: 'Templates', where: 'Project tab', words: 'start from design basis', run: dialog('templates') },
    { icon: 'steps', label: 'Design steps', where: 'Design tab', words: 'progress what is open', run: dialog('steps') },
    { icon: 'revisions', label: 'Revisions', where: 'Design tab', words: 'compare issue history versions', run: dialog('revisions') },
    { icon: 'reports', label: 'Reports', where: 'Design tab', words: 'pdf excel print', run: dialog('reports') },
    { icon: 'clearanceTables', label: 'Clearance tables', where: 'Design tab', words: 'ngcp pec right of way standard', run: () => setLayout({ clearances: true }) },
    { icon: 'folderOpen', label: 'New or open project', where: 'Project name menu', words: 'projects rename delete switch create', run: () => document.querySelector<HTMLButtonElement>('.proj-btn')?.click() },
    { icon: 'trash', label: 'Clear map…', where: 'Project name menu', words: 'remove everything start over empty', careful: true, run: clearMap },
    { icon: 'undo', label: 'Undo', where: 'Title bar', key: 'Ctrl+Z', run: () => { if (undo()) runtime.ctrl?.refresh(); } },
    { icon: 'redo', label: 'Redo', where: 'Title bar', key: 'Ctrl+Y', run: () => { if (redo()) runtime.ctrl?.refresh(); } },
    // build
    { icon: 'select', label: 'Select', where: 'Build tab', key: 'V', words: 'inspect pointer', run: () => setTool('select') },
    { icon: 'move', label: 'Move', where: 'Build tab', key: 'M', words: 'structure tower', run: () => setTool('move') },
    { icon: 'trash', label: 'Delete', where: 'Build tab', key: 'X', words: 'demolish remove bulldoze structure tower', run: () => setTool('bulldoze') },
    ...STRUCTURE_DEFS.filter((d) => !d.hidden).map((d): Command => ({
      icon: structureIcon(d.icon), label: d.name, where: d.category === 'tower' ? 'Build tab' : `Build tab, ${d.category === 'pole' ? 'Poles' : d.category === 'substation' ? 'Substation' : 'Plant'}`, words: `${d.short} place add build`,
      run: () => { setTool('build', d.id); if (d.nominalVoltage) useStore.getState().setVoltage(d.nominalVoltage); },
    })),
    ...(Object.keys(VOLTAGES) as VoltageId[]).map((v): Command => ({
      icon: 'line', label: `Voltage ${VOLTAGES[v].label}`, where: 'Build tab', on: s.voltage === v,
      // as its button: not while a structure is placed that is not made for it
      run: () => { const def = s.buildDefId ? DEF_BY_ID[s.buildDefId] : null; if (def && !defSupports(def, v)) setTool('select'); useStore.getState().setVoltage(v); },
    })),
    { icon: 'row', label: 'Corridor', where: 'Design tab', words: 'right of way row width left', run: dialog('corridor') },
    { icon: 'landUse', label: 'Areas', where: 'Design tab', words: 'restricted no structure cost land', run: dialog('areas') },
    // lines, roads, measuring
    ...STRINGING_TOOLS.map((t): Command => ({
      icon: structureIcon(t.icon), label: t.id === 'connect' ? 'String' : t.name.replace('Auto Route · ', 'Auto route, '), where: t.tool === 'route' ? 'Build tab, Auto route' : 'Build tab', key: t.key,
      words: t.id === 'connect' ? 'conductors wires connect span' : t.id === 'unstring' ? 'remove conductors wires span' : 'line automatic towers', run: () => startStringingTool(t),
    })),
    { icon: 'road', label: 'Roads', where: 'Build tab', key: 'G', words: 'access road draw edit', run: () => setTool('road') },
    ...ROAD_CLASSES.map((c): Command => ({ icon: 'layers', label: ROAD_STYLE[c].plural, where: 'Road list on the map', words: 'show hide layer', on: s.roadVis[c], run: () => s.setRoadVis(c, !s.roadVis[c]) })),
    { icon: 'ruler', label: 'Ruler', where: 'Map buttons', key: 'L', words: 'measure distance length', run: () => setTool('ruler') },
    { icon: 'draw', label: 'Shapes', where: 'Map buttons', key: 'P', words: 'draw line area rectangle circle', run: () => setTool('draw') },
    // views
    { icon: 'plan', label: 'Plan view', where: 'View tabs', key: '1', words: 'top map 2d', run: () => openMapView('plan') },
    { icon: 'view3d', label: '3D view', where: 'View tabs', key: '2', words: 'oblique map', run: () => openMapView('3d') },
    ...(['profile', 'schedule', 'quantities', 'checks'] as const).map((id): Command => ({
      icon: id, label: PANEL_NAME[id], where: 'View tabs', words: { profile: 'sheets sag drawing print dwg spot', schedule: 'table coordinates list structures soil extension', quantities: 'take-off materials bill hardware', checks: 'findings errors warnings clearance' }[id], run: full(id),
    })),
    { icon: 'splitView', label: 'Split view', where: 'View tabs', words: 'show with map below bottom panel', on: l.dock && !l.full && !l.max, run: splitView },
    { icon: 'groundView', label: 'Ground view', where: 'Map buttons, in 3D', key: '3', words: 'level view camera', run: () => setView('ground') },
    { icon: 'fit', label: 'Fit the network', where: 'Map buttons', words: 'whole project line zoom all home', run: () => { showMap(); runtime.nav?.forgetReturn(); if (runtime.map) flyHome(runtime.map); } },
    { icon: 'resetView', label: 'Reset the view', where: 'Right-click on the map', key: 'R', words: 'north camera', run: () => { showMap(); runtime.nav?.forgetReturn(); if (runtime.map) resetView(runtime.map); } },
    { icon: 'locate', label: 'Face north', where: 'Compass', key: 'N', words: 'rotate bearing', run: () => { showMap(); if (runtime.map) northUp(runtime.map); } },
    // what the map shows
    { icon: 'layers', label: 'Place names', where: 'View tab', words: 'place labels towns show hide layer', ...flip('labels') },
    { icon: 'layers', label: 'Structure names', where: 'View tab', words: 'tower names labels show hide layer', ...flip('towerNames') },
    { icon: 'layers', label: 'ROW corridor', where: 'View tab', words: 'right of way show hide layer', ...flip('row') },
    { icon: 'layers', label: 'Centreline', where: 'View tab', words: 'centerline alignment show hide layer', ...flip('centerline') },
    ...(['satellite', 'streets', 'topo'] as const).map((b): Command => ({ icon: 'layers', label: { satellite: 'Satellite', streets: 'Streets', topo: 'Topographic' }[b], where: 'View tab', words: 'base map basemap', on: env.basemap === b, run: () => setEnv({ basemap: b }) })),
    ...(Object.keys(COLOUR_BY) as ColourBy[]).map((k): Command => ({ icon: 'layers', label: `Colour by: ${COLOUR_BY[k].toLowerCase()}`, where: 'View tab', words: 'color', run: () => setColourBy(k) })),
    { icon: 'labels', label: 'Labels', where: 'View tab', words: 'symbols text structures spans', run: openLabels },
    { icon: 'explorer', label: 'Project Explorer', where: 'View tab, Workspace', words: 'show panel tree list', run: () => showPanel('explorer') },
    { icon: 'properties', label: 'Properties', where: 'View tab, Workspace', words: 'show panel edit', run: () => showPanel('properties') },
    { icon: 'columns', label: 'Tools row', where: 'View tab, Workspace', words: 'show hide ribbon', on: l.tools, run: () => setLayout({ tools: !l.tools }) },
    { icon: l.max ? 'unmaximize' : 'maximize', label: l.max ? 'Bring the panels back' : 'Maximize the drawing', where: 'View tabs', words: 'maximize hide panels full screen', run: () => setLayout({ max: !l.max }) },
    // export
    { icon: 'excel', label: 'Tower schedule (Excel)', where: 'Project tab', words: 'export xlsx coordinates', run: () => void runExport('xlsx') },
    { icon: 'structureList', label: 'Structure list', where: 'Project tab', words: 'export excel xlsx', run: () => void runExport('list') },
    { icon: 'googleEarth', label: 'Google Earth', where: 'Project tab', words: 'export kmz kml', run: () => void runExport('kmz') },
    { icon: 'autocad', label: 'AutoCAD', where: 'Project tab', words: 'export dwg cad', run: () => void runExport('dwg') },
    { icon: 'columns', label: 'Structure list details', where: 'Tower schedule, Columns', words: 'extension soil class remarks hardware legs body', run: () => { setLayout({ full: 'schedule' }); applySet(SETS.find((q) => q.id === 'list')!.cols); } },
    { icon: 'schedule', label: 'Coordinate system', where: 'Project tab', words: 'prs92 ptm utm luzon wgs84 zone easting northing', run: () => { setLayout({ tab: 'project', tools: true }); window.setTimeout(() => document.querySelector<HTMLElement>('.ribbon .crs-select')?.focus()); } },
    // app
    { icon: 'settings', label: 'Settings', where: 'Title bar', words: 'preferences options shadows glow wind terrain height exaggeration effects', run: () => setLayout({ settings: true }) },
    { icon: isDark(l.theme) ? 'sun' : 'moon', label: isDark(l.theme) ? 'Light theme' : 'Dark theme', where: 'Title bar', words: 'light dark mode theme appearance', run: () => setLayout({ theme: isDark(l.theme) ? 'light' : 'dark' }) },
    { icon: 'help', label: 'Help', where: 'Title bar', words: 'start how keyboard mouse keys shortcuts', run: () => s.set({ showWelcome: true }) },
    { icon: 'layers', label: 'Clouds', where: 'Settings', words: 'weather show hide', ...flip('clouds') },
    { icon: 'layers', label: 'Rain', where: 'Settings', words: 'weather storm show hide', ...flip('rain') },
  ];
}

