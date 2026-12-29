import { LineInsulators, readInsulators } from './takeoff';
import { create } from 'zustand';
import { DEF_BY_ID, defSupports, getModel, insulatorRange } from '../catalog/structures';
import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { computeNetwork, neighbours, NetworkInfo } from '../network/connectivity';
import { EMPTY_EXPLORER, ExplorerData, Folder, folderName, foldersIn, keyOf, lineMeta, LineMeta, readExplorer, readOpen, setLineMeta, splitKey } from './explorer';
import { bearingDeg, distanceM, enuOffset, LL } from './geo';
import { itemsBounds, OverlayItem } from './kmlImport';
import { CrsId, isCrsId, setActiveCrs, setNet } from './crs';
import { readOverlays } from './drawings';
import { Crossing, LineDesign, EMPTY_DESIGN, readConstants, readCrossings, readDesign, readZones, setActiveDesign, WireConstants, Zone } from './lineDesign';
import { migrateRoadClass, roadId, ROAD_CLASSES } from './roads';
import { EMPTY_SHEET, readSheetInfo, SheetInfo } from './sheetInfo';
import { LineNote, readNotes } from '../network/lineNotes';
import { traceLines } from '../network/lines';
import { GroundPt, readGround, setActiveGround } from './surveyGround';
import { surveyedElev } from './terrain';
import { readExtension } from './extensions';
import { typePatch } from './structureEdits';
import { dropRevisions } from '../ui/revisionDb';
import type { Overlay, ProjectMeta, Road, RoadClass, Selection, Span, Structure, Tool } from './types';

const ROAD_VIS_KEY = 'phgrid.roadVis';
function loadRoadVis(): Record<RoadClass, boolean> {
  try {
    const d = JSON.parse(localStorage.getItem(ROAD_VIS_KEY) ?? '{}');
    return Object.fromEntries(ROAD_CLASSES.map((c) => [c, d[c] !== false])) as Record<RoadClass, boolean>;
  } catch {
    return { existing: true, proposed: true, public: true };
  }
}

const D2R = Math.PI / 180;
/** Single-network save used before projects existed; migrated into the first project. */
const SAVE_KEY = 'phgrid.save.v1';
const PROJECTS_KEY = 'phgrid.projects.v1';
const projectKey = (id: string) => `phgrid.project.${id}`;
/** Imported Google Earth drawings of a project, kept apart from its network. */
const overlayKey = (id: string) => `phgrid.overlays.${id}`;
const rulerKey = (id: string) => `phgrid.rulers.${id}`;
let idSeq = 0;
export const newId = (p: string) => `${p}${Date.now().toString(36)}${(idSeq++).toString(36)}`;

export interface Env {
  wind: number;
  rain: boolean;
  clouds: boolean;
  shadows: boolean;
  glow: boolean;
  flow: boolean;
  /** Slowly orbit a structure or span after double-clicking it. */
  orbit: boolean;
  basemap: 'satellite' | 'streets' | 'topo';
  labels: boolean;
  /** Show NGCP Right-of-Way (ROW) corridor along tower alignments. */
  row: boolean;
  /** Show NGCP voltage-colored centerline along tower alignments. */
  centerline: boolean;
  /** Show each structure's name floating above it. */
  towerNames: boolean;
  /**
   * Min. distance (m) from another line's centerline to a tower centre; closer is
   * blocked. 0 = use that line's ROW half-width (centre may not enter its ROW).
   */
  rowMinCenterM: number;
  exaggeration: number;
}

const ROW_MIN_CENTER_KEY = 'phgrid.rowMinCenterM';
function loadRowMinCenter(): number {
  try { return Math.max(0, Number(localStorage.getItem(ROW_MIN_CENTER_KEY)) || 0); } catch { return 0; }
}

export type LinkCheck =
  | { ok: true; voltage: VoltageId; slotsA: number[]; slotsB: number[]; dist: number }
  | { ok: false; reason: string; dist: number };

interface State {
  structures: Record<string, Structure>;
  spans: Record<string, Span>;
  network: NetworkInfo;
  /** Access roads of the project (independent of the line structures). */
  roads: Record<string, Road>;
  /** The selected access road (Access Road tool). */
  roadSel: string | null;
  addRoad: (r: Omit<Road, 'id' | 'no'>) => string;
  patchRoad: (id: string, p: Partial<Omit<Road, 'id'>>) => void;
  removeRoad: (id: string) => void;
  /** Which road classifications are shown on the map (legend toggles; a view setting). */
  roadVis: Record<RoadClass, boolean>;
  setRoadVis: (c: RoadClass, on: boolean) => void;
  /** Add several roads in one step (KML import). */
  addRoads: (rs: Omit<Road, 'id' | 'no'>[]) => void;
  /** Coordinate reference system the project shows and exports Easting / Northing in. */
  crs: CrsId;
  setCrs: (c: CrsId) => void;
  /** Sag and clearance values of the project's lines. */
  design: LineDesign;
  setDesign: (d: LineDesign) => void;
  /** Lines crossed by the project's lines, entered by hand. */
  crossings: Record<string, Crossing>;
  putCrossing: (c: Omit<Crossing, 'id'> & { id?: string }) => void;
  removeCrossing: (id: string) => void;
  /** Land use along the lines, with the clearance to keep over it. */
  zones: Record<string, Zone>;
  putZone: (z: Omit<Zone, 'id'> & { id?: string }) => void;
  removeZone: (id: string) => void;
  /** Trees, buildings, roads, rivers and underground parts along the lines. */
  notes: Record<string, LineNote>;
  putNote: (n: Omit<LineNote, 'id'> & { id?: string }) => void;
  removeNote: (id: string) => void;
  /** Surveyed ground levels. */
  ground: GroundPt[];
  setGround: (g: GroundPt[]) => void;
  /**
   * Add structures in line order as one undo step, stringing each to the one before it
   * when `link` is on. Returns their ids, and why any two could not be strung.
   */
  addLine: (items: Omit<Structure, 'id' | 'no' | 'builtAt' | 'rotation' | 'manualRot'>[], link: boolean) => { ids: string[]; failed: string[] };
  /** Title block and tables of the printed sheets. */
  sheet: SheetInfo;
  setSheet: (p: Partial<SheetInfo>) => void;
  /** A span's own catenary constants. */
  patchSpan: (id: string, p: WireConstants) => void;
  /** Constants of several spans, together with the line design they come from, in one step. */
  applySag: (design: LineDesign, spans: Record<string, WireConstants>) => void;

  tool: Tool;
  buildDefId: string | null;
  voltage: VoltageId;
  chainFrom: string | null;
  selected: Selection | null;
  /** Structures picked with Ctrl+click (2 or more = a multi-selection). */
  multi: string[];
  /** The line shown in the Plan & profile panel (any structure or span on it). */
  profileOf: Selection | null;
  /** Google Earth files shown on the map as reference drawings (this project's). */
  overlays: Overlay[];
  addOverlay: (o: Omit<Overlay, 'id'>) => void;
  patchItem: (id: string, p: Partial<Pick<OverlayItem, 'name' | 'color' | 'width' | 'pinColor' | 'fillColor'>>) => void;
  renameOverlay: (id: string, name: string) => void;
  /** Copy an item of a drawing, in the same drawing and folder. Returns the copy's id. */
  copyItem: (id: string) => string | null;
  removeOverlay: (id: string) => void;
  /** Folders, line names and hidden objects of the Project Explorer (see core/explorer.ts for the keys). */
  explorer: ExplorerData;
  /** Folders opened or closed in the explorer. Saved with the project, but not a step to undo. */
  treeOpen: Record<string, boolean>;
  /** What is selected when it is not a structure, a span or a road: an explorer key. */
  pick: string | null;
  /** Several objects selected together, as explorer keys. Used when they are not all structures, which are in `multi`. */
  picks: string[];
  /** Select any object by its explorer key; null = nothing. */
  choose: (key: string | null) => void;
  /** Select these together, whatever they are. */
  chooseMany: (keys: string[]) => void;
  /** Add an object to what is selected, or take it out. */
  toggleKey: (key: string) => void;
  /** Show or hide objects on the map. Their data stays as it is. */
  setVisible: (keys: string[], on: boolean) => void;
  putFolder: (f: Omit<Folder, 'id'> & { id?: string }) => string;
  /** Put objects, lines (by a span of theirs) and folders in a folder; null = back to their usual group, or the top. */
  moveTo: (keys: string[], folder: string | null) => void;
  /** Remove a folder. What is in it goes to the folder above, or back to its usual group. */
  removeFolder: (id: string) => void;
  /** Delete objects from the project as one step. Spans go with their structures. */
  removeObjects: (keys: string[], folders?: string[]) => void;
  nameLine: (span: string, name: string) => void;
  /** The length the wires of a line are ordered for (m); null = the length of the line. */
  setLineLength: (span: string, m: number | null) => void;
  /** Insulator numbers of a line that differ from the rules. */
  setLineInsulators: (span: string, own: LineInsulators) => void;
  /**
   * Info-panel edit of one structure: changes show live but stay unsaved until
   * Save; Cancel, closing the panel or selecting something else puts back `base`.
   */
  edit: { id: string; base: Record<string, Structure>; hist?: number } | null;
  /** How many undo / redo steps are available (for the buttons). */
  history: { undo: number; redo: number };
  saveEdit: () => void;
  cancelEdit: () => void;
  /** Rename right away (schedule table), outside any pending info-panel edit. */
  renameStructure: (id: string, name: string) => void;
  /** Change a line structure's tower/pole type. Pass immediate=true from the schedule table. */
  changeStructureType: (id: string, defId: string, immediate?: boolean) => void;
  /** Commit the current position/rotation of a structure (and its neighbours) into any active edit base. */
  commitScheduleEdit: (id: string) => void;
  movingId: string | null;
  moveOrigin: { lng: number; lat: number; rotation: number } | null;
  autoConnect: boolean;
  autoOrient: boolean;
  /** Manual heading for the placement ghost, or null to follow the line. */
  ghostRot: number | null;
  showWelcome: boolean;
  env: Env;
  /** Saved projects (newest activity first) and the one being edited. */
  projects: ProjectMeta[];
  projectId: string;
  /**
   * Set while another tab has this project: nothing is saved from here. 'open' = it was open
   * there first, 'taken' = the user carried on with it there.
   */
  held: null | 'open' | 'taken';
  /** Counts up each time a project is read from the browser's storage. */
  loads: number;
  /** The last autosave did not reach the browser's storage. */
  saveFailed: boolean;

  setTool: (t: Tool, defId?: string | null) => void;
  setVoltage: (v: VoltageId) => void;
  setEnv: (p: Partial<Env>) => void;
  set: (p: Partial<State>) => void;
  placeStructure: (s: Omit<Structure, 'id' | 'builtAt'>, builtAt?: number) => string;
  connect: (a: string, b: string, builtAt?: number) => string | null;
  removeStructure: (id: string) => void;
  removeSpan: (id: string) => void;
  /** Remove several structures (and their spans) in one step. */
  removeStructures: (ids: string[]) => void;
  /** Ctrl+click: add a structure to, or take it out of, the multi-selection. */
  toggleMulti: (id: string) => void;
  patchStructure: (id: string, p: Partial<Structure>, reorientNeighbours?: boolean) => void;
  /** Patch several structures at once, then re-orient them and their neighbours. */
  patchStructures: (p: Record<string, Partial<Structure>>) => void;
  /** Positions before the last "Straighten section", for its Undo button. */
  alignUndo: { key: string; prev: Record<string, Partial<Structure>> } | null;
  setElevs: (e: Record<string, number>) => void;
  rotateSelected: (deg: number) => void;
  clearAll: () => void;
  importSave: (json: string) => boolean;
  exportSave: () => string;
  /** `start` = what it begins with instead of the usual values, e.g. from a template. */
  newProject: (name: string, start?: Partial<Pick<Saved, 'design' | 'sheet' | 'crs'>>) => void;
  openProject: (id: string) => void;
  renameProject: (id: string, name: string) => void;
  deleteProject: (id: string) => void;
}

function freeBays(S: Structure, spans: Record<string, Span>): number[] {
  const used = new Set<number>();
  for (const sp of Object.values(spans)) {
    if (sp.a === S.id) sp.slotsA.forEach((i) => used.add(i));
    if (sp.b === S.id) sp.slotsB.forEach((i) => used.add(i));
  }
  return getModel(S.defId, S.voltage).circuits.map((_, i) => i).filter((i) => !used.has(i));
}

/** Nearest free bays on a station to the structure the line comes from. */
function pickBays(S: Structure, towards: LL, n: number, free: number[]): number[] {
  const m = getModel(S.defId, S.voltage);
  const [e, nn] = enuOffset(S, towards);
  const b = S.rotation * D2R;
  const dist = (i: number) => {
    const c = m.circuits[i][1];
    const E = c.x * Math.cos(b) + c.y * Math.sin(b);
    const N = -c.x * Math.sin(b) + c.y * Math.cos(b);
    return Math.hypot(E - e, N - nn);
  };
  return [...free].sort((x, y) => dist(x) - dist(y)).slice(0, n).sort((x, y) => x - y);
}

/** Can a line be strung between A and B? B may be a not-yet-placed ghost. */
export function checkLink(A: Structure, B: Structure, spans: Record<string, Span>, fallbackVoltage: VoltageId): LinkCheck {
  const dA = DEF_BY_ID[A.defId];
  const dB = DEF_BY_ID[B.defId];
  const dist = distanceM(A, B);
  const fail = (reason: string): LinkCheck => ({ ok: false, reason, dist });
  if (A.id === B.id) return fail('Pick a different structure');
  for (const s of Object.values(spans)) {
    if ((s.a === A.id && s.b === B.id) || (s.a === B.id && s.b === A.id)) return fail('Already connected');
  }
  const lineA = dA.voltages !== 'any';
  const lineB = dB.voltages !== 'any';
  if (lineA && lineB && A.voltage !== B.voltage)
    return fail(`Voltage mismatch: ${VOLTAGES[A.voltage].label} ↔ ${VOLTAGES[B.voltage].label}. Use a substation to change voltage`);
  const voltage = lineA ? A.voltage : lineB ? B.voltage : fallbackVoltage;
  const V = VOLTAGES[voltage];
  const mA = getModel(A.defId, A.voltage);
  const mB = getModel(B.defId, B.voltage);
  const max = V.maxSpan * Math.min(dA.spanFactor, dB.spanFactor);
  // low structures (diving structures, poles) stand close together where a line ducks under
  // another: for them the usual minimum span is only a warning
  const low = [dA, dB].some((d) => d.id === 'diving' || d.category === 'pole');
  const min = low ? (mA.radius + mB.radius) * 0.75 : Math.max(V.minSpan, mA.radius + mB.radius);
  if (dist > max) return fail(`Span too long: ${dist.toFixed(0)} m (max ${max.toFixed(0)} m for ${V.label})`);
  if (dist < min) return fail(`Span too short: ${dist.toFixed(0) === min.toFixed(0) ? Math.floor(dist * 10) / 10 : dist.toFixed(0)} m (min ${min.toFixed(0)} m)`);
  const fa = mA.exclusive ? freeBays(A, spans) : null;
  const fb = mB.exclusive ? freeBays(B, spans) : null;
  const n = Math.min(fa ? fa.length : mA.circuits.length, fb ? fb.length : mB.circuits.length);
  if (n === 0) return fail(`No free line bay at the ${(fa && !fa.length ? dA : dB).short.toLowerCase()}`);
  return {
    ok: true, voltage, dist,
    slotsA: fa ? pickBays(A, B, n, fa) : [],
    slotsB: fb ? pickBays(B, A, n, fb) : [],
  };
}

/** Heading that puts a line structure's crossarms square to the line (bisector at angles). */
export function autoRotation(st: Structure, structures: Record<string, Structure>, spans: Record<string, Span>): number | null {
  if (DEF_BY_ID[st.defId].role !== 'line' || st.manualRot) return null;
  const nb = neighbours(st.id, spans).filter((n) => structures[n.other]);
  if (nb.length === 1) return bearingDeg(st, structures[nb[0].other]);
  if (nb.length === 2) {
    const b1 = bearingDeg(st, structures[nb[0].other]) * D2R;
    const b2 = bearingDeg(st, structures[nb[1].other]) * D2R;
    const e = Math.sin(b2) - Math.sin(b1);
    const n = Math.cos(b2) - Math.cos(b1);
    if (Math.hypot(e, n) < 1e-3) return (b1 / D2R + 90) % 360;
    return ((Math.atan2(e, n) / D2R) + 360) % 360;
  }
  return null;
}

function reoriented(structures: Record<string, Structure>, spans: Record<string, Span>, ids: string[], enabled: boolean) {
  if (!enabled) return structures;
  let out = structures;
  for (const id of ids) {
    const st = out[id];
    if (!st) continue;
    const r = autoRotation(st, out, spans);
    if (r != null && Math.abs(r - st.rotation) > 0.01) {
      if (out === structures) out = { ...structures };
      out[id] = { ...st, rotation: r };
    }
  }
  return out;
}

type NetData = {
  structures: Record<string, Structure>; spans: Record<string, Span>; roads: Record<string, Road>; crs: CrsId;
  design: LineDesign; crossings: Record<string, Crossing>; sheet: SheetInfo; zones: Record<string, Zone>; ground: GroundPt[];
  notes: Record<string, LineNote>;
  explorer: ExplorerData;
};
/** A project as it is saved. */
export type Saved = NetData & { treeOpen: Record<string, boolean> };
/** Hand the values used by the drawing and the checks to them. */
function activate(d: Pick<NetData, 'design' | 'ground'>) {
  setActiveDesign(d.design);
  setActiveGround(d.ground);
}
const EMPTY = (): Saved => ({ structures: {}, spans: {}, roads: {}, crs: 'auto', design: EMPTY_DESIGN(), crossings: {}, sheet: EMPTY_SHEET(), zones: {}, ground: [], notes: {}, explorer: EMPTY_EXPLORER(), treeOpen: {} });

/** The optional design details of a structure, keeping only sensible values. */
function readDetails(s: any): Partial<Structure> {
  const n = (v: unknown, max: number) => (typeof v === 'number' && isFinite(v) && v > 0 && v <= max ? v : undefined);
  const a = s.attach;
  const attach = a && [a.gw, a.top, a.mid, a.low].every((v) => n(v, 300)) ? { gw: a.gw, top: a.top, mid: a.mid, low: a.low } : undefined;
  const q = s.survey;
  const survey = q && [q.z, q.lng, q.lat].every((v) => typeof v === 'number' && isFinite(v)) ? { z: q.z, lng: q.lng, lat: q.lat } : undefined;
  const word = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
  const l = s.list;
  const list = l && typeof l === 'object' ? {
    body: word(l.body, 30), soil: word(l.soil, 20), remarks: word(l.remarks, 200),
    legs: Array.isArray(l.legs) && l.legs.some((q: unknown) => word(q, 20)) ? [0, 1, 2, 3].map((i) => word(l.legs[i], 20) ?? '') as [string, string, string, string] : undefined,
    hw: l.hw && typeof l.hw === 'object' ? Object.fromEntries(Object.entries(l.hw).filter(([, v]) => typeof v === 'number' && isFinite(v) && v >= 0 && v < 1000).slice(0, 30)) as Record<string, number> : undefined,
  } : undefined;
  return { list: list && Object.values(list).some((v) => v != null) ? list : undefined, typeCode: typeof s.typeCode === 'string' && s.typeCode.trim() ? s.typeCode.trim().slice(0, 40) : undefined, heightM: n(s.heightM, 300), attach, survey,
    ext: readExtension(s.ext), towerId: word(s.towerId, 120) };
}

function readJson(key: string): any {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null; // corrupt save or storage unavailable
  }
}
/** False when the browser refused to store it (storage full or unavailable). */
function writeJson(key: string, v: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(v));
    return true;
  } catch {
    return false;
  }
}

function loadOverlays(id: string): Overlay[] {
  const d = readJson(overlayKey(id));
  // items saved before they had ids get one from their place in the file, the same at every load
  return Array.isArray(d) ? d.filter((o) => o && Array.isArray(o.items) && Array.isArray(o.bounds))
    .map((o) => ({ ...o, items: o.items.filter((it: unknown) => it && typeof it === 'object').map((it: OverlayItem, i: number) => (it.id ? it : { ...it, id: `${o.id}-${i}` })) })) : [];
}

function loadProjectData(id: string): Saved {
  const d = readJson(projectKey(id));
  return d && d.structures && d.spans ? sanitize(d) : EMPTY();
}

/** The project this window has open, so a refresh does not bring up the one of another window. */
const WINDOW_KEY = 'phgrid.window.project';
function windowProject(): string | null {
  try { return sessionStorage.getItem(WINDOW_KEY); } catch { return null; }
}
function setWindowProject(id: string) {
  try { sessionStorage.setItem(WINDOW_KEY, id); } catch { /* storage unavailable */ }
}

/** Project list + the current project's network; migrates the old single save into "My network". */
function loadProjects(): { projects: ProjectMeta[]; projectId: string; data: Saved } {
  const idx = readJson(PROJECTS_KEY);
  if (idx && Array.isArray(idx.list) && idx.list.length) {
    const projects: ProjectMeta[] = idx.list;
    // this window's own project, else the last one used in this browser
    const projectId = [windowProject(), idx.current].find((id) => projects.some((p) => p.id === id)) ?? projects[0].id;
    return { projects, projectId, data: loadProjectData(projectId) };
  }
  const now = Date.now();
  const first: ProjectMeta = { id: newId('p'), name: 'My network', created: now, updated: now };
  const old = readJson(SAVE_KEY);
  const data = old && old.structures && old.spans ? sanitize(old) : EMPTY();
  writeJson(projectKey(first.id), { version: 1, ...data });
  writeJson(PROJECTS_KEY, { current: first.id, list: [first] });
  return { projects: [first], projectId: first.id, data };
}

/** Read a saved project; what is damaged is left out. */
export function sanitize(d: any): Saved {
  const structures: Record<string, Structure> = {};
  const spans: Record<string, Span> = {};
  for (const s of Object.values<any>(d.structures)) {
    if (s && DEF_BY_ID[s.defId] && VOLTAGES[s.voltage as VoltageId] && isFinite(s.lng) && isFinite(s.lat))
      structures[s.id] = { ...s, elev: s.elev ?? 0, builtAt: 0, insLen: typeof s.insLen === 'number' && s.insLen > 0 ? s.insLen : undefined,
        name: typeof s.name === 'string' && s.name.trim() ? s.name.trim().slice(0, MAX_NAME) : undefined, ...readDetails(s) };
  }
  // number any structures saved before numbering existed, in their saved order
  let next = nextNo(structures);
  for (const st of Object.values(structures)) if (!(st.no! > 0)) st.no = next++;
  for (const s of Object.values<any>(d.spans)) {
    if (s && structures[s.a] && structures[s.b] && VOLTAGES[s.voltage as VoltageId])
      spans[s.id] = { ...s, slotsA: s.slotsA ?? [], slotsB: s.slotsB ?? [], builtAt: 0, C: undefined, gwC: undefined, hotC: undefined, hotGwC: undefined, coldC: undefined, coldGwC: undefined, windC: undefined, windGwC: undefined, ...readConstants(s) };
  }
  // access roads and the coordinate system came later: older saves have neither
  const roads: Record<string, Road> = {};
  let rn = 1;
  for (const r of Object.values<any>(d.roads ?? {})) {
    if (!r || typeof r.id !== 'string' || !Array.isArray(r.pts)) continue;
    const pts = r.pts
      .filter((q: any) => q && isFinite(q.lng) && isFinite(q.lat))
      .map((q: any) => ({ lng: +q.lng, lat: +q.lat, ...(typeof q.st === 'string' && structures[q.st] ? { st: q.st } : {}) }));
    if (pts.length < 2) continue;
    roads[r.id] = {
      id: r.id, no: r.no > 0 ? r.no : rn, cls: migrateRoadClass(r.cls),
      widthM: isFinite(r.widthM) && r.widthM > 0 ? Math.min(60, +r.widthM) : 4, pts,
      ...(typeof r.name === 'string' && r.name.trim() ? { name: r.name.trim().slice(0, MAX_NAME) } : {}),
      ...(typeof r.remarks === 'string' && r.remarks.trim() ? { remarks: r.remarks.slice(0, MAX_REMARKS) } : {}),
      ...(r.hidden === true ? { hidden: true } : {}),
    };
    rn = Math.max(rn, roads[r.id].no) + 1;
  }
  const crossings = readCrossings(d.crossings);
  const zones = readZones(d.zones);
  const notes = readNotes(d.notes);
  const kept: Record<string, Record<string, unknown>> = { s: structures, c: spans, r: roads, x: crossings, z: zones, n: notes };
  // drawings are saved apart, so what is said about them is kept as it is
  const has = (key: string) => { const [k, id] = splitKey(key); return kept[k] ? !!kept[k][id] : k === 'o' || k === 'i'; };
  return {
    structures, spans, roads, crs: isCrsId(d.crs) ? d.crs : 'auto',
    design: readDesign(d.design), crossings, sheet: readSheetInfo(d.sheet), zones, ground: readGround(d.ground), notes,
    explorer: readExplorer(d.explorer, has), treeOpen: readOpen(d.treeOpen),
  };
}

/** Everything that is selected, as explorer keys; the last one was picked last. */
export function selectedKeys(s: Pick<State, 'selected' | 'multi' | 'roadSel' | 'pick' | 'picks'>): string[] {
  if (s.picks.length) return s.picks;
  if (s.multi.length) return s.multi.map((id) => keyOf('s', id));
  const one = s.selected ? keyOf(s.selected.kind === 'structure' ? 's' : 'c', s.selected.id) : s.roadSel ? keyOf('r', s.roadSel) : s.pick;
  return one ? [one] : [];
}

export const MAX_REMARKS = 500;

/** The access road's label: its name if it has one, else its ID (AR-01 …). */
export function roadTag(r: Road): string {
  return r.name?.trim() || roadId(r);
}

/** A road's points, with vertices attached to a structure following that structure. */
export function roadPath(r: Road, structures: Record<string, Structure>): LL[] {
  return r.pts.map((p) => (p.st && structures[p.st] ? { lng: structures[p.st].lng, lat: structures[p.st].lat } : { lng: p.lng, lat: p.lat }));
}

function nextNo(structures: Record<string, Structure>): number {
  let max = 0;
  for (const s of Object.values(structures)) if (s.no! > max) max = s.no!;
  return max + 1;
}

/** The automatic number: "T-007" for line structures, "SS-002" for stations etc. */
export function autoTag(st: Structure): string {
  const role = DEF_BY_ID[st.defId]?.role;
  const p = DEF_BY_ID[st.defId]?.tagPrefix ?? (role === 'substation' ? 'SS' : role === 'source' ? 'PP' : 'T');
  return `${p}-${String(st.no ?? 0).padStart(3, '0')}`;
}

/** The structure's name: the one you gave it, or its automatic number. */
export function structureTag(st: Structure): string {
  return st.name?.trim() || autoTag(st);
}

export const MAX_NAME = 40;

/** Names must be unique within the project (they label pins, exports and drawings). */
export function nameProblem(id: string, name: string): string | null {
  const v = name.trim();
  if (!v) return null;
  const clash = Object.values(useStore.getState().structures).find((o) => o.id !== id && structureTag(o).toLowerCase() === v.toLowerCase());
  return clash ? `"${v}" is already used${clash.name ? ` by ${autoTag(clash)}` : ''}; names must be unique` : null;
}

/** Fields an info-panel edit can change; Cancel puts these back. */
const DIRTY_FIELDS = ['defId', 'lng', 'lat', 'rotation', 'manualRot', 'insLen', 'name', 'typeCode', 'heightM', 'attach', 'survey', 'ext', 'towerId'] as const;
const EDIT_FIELDS = [...DIRTY_FIELDS, 'elev'] as const;

function changedIds(base: Record<string, Structure>, now: Record<string, Structure>): string[] {
  if (base === now) return [];
  const out: string[] = [];
  for (const [id, b] of Object.entries(base)) {
    const c = now[id];
    if (c && c !== b && DIRTY_FIELDS.some((f) => (c[f] ?? null) !== (b[f] ?? null))) out.push(id);
  }
  return out;
}

/** The structures as they were before the current (unsaved) info-panel edit. */
function committed(s: { structures: Record<string, Structure>; edit: { base: Record<string, Structure> } | null }) {
  if (!s.edit) return s.structures;
  const ids = changedIds(s.edit.base, s.structures);
  if (!ids.length) return s.structures;
  const out = { ...s.structures };
  for (const id of ids) {
    const b = s.edit.base[id];
    out[id] = { ...out[id], ...Object.fromEntries(EDIT_FIELDS.map((f) => [f, b[f]])) };
  }
  return out;
}

/** True when the structure being edited in the info panel has unsaved changes. */
export function editDirty(s: { structures: Record<string, Structure>; edit: { base: Record<string, Structure> } | null }) {
  return !!s.edit && changedIds(s.edit.base, s.structures).length > 0;
}

const boot = loadProjects();
const initial = boot.data;
activate(initial);

export const useStore = create<State>()((set, get) => ({
  structures: initial.structures,
  spans: initial.spans,
  network: computeNetwork(initial.structures, initial.spans),
  roads: initial.roads,
  roadSel: null,
  addRoad: (r) => {
    const id = newId('r');
    const no = Object.values(get().roads).reduce((m, x) => Math.max(m, x.no), 0) + 1;
    set({ roads: { ...get().roads, [id]: { ...r, id, no } }, roadSel: id });
    return id;
  },
  patchRoad: (id, p) => {
    const r = get().roads[id];
    if (!r) return;
    const next: Road = { ...r, ...p };
    if (p.name !== undefined) next.name = p.name?.trim().slice(0, MAX_NAME) || undefined;
    if (p.remarks !== undefined) next.remarks = p.remarks?.slice(0, MAX_REMARKS) || undefined;
    if (p.hidden === false) delete next.hidden;
    if (next.pts.length < 2) return;
    set({ roads: { ...get().roads, [id]: next } });
  },
  roadVis: loadRoadVis(),
  setRoadVis: (c, on) => {
    const roadVis = { ...get().roadVis, [c]: on };
    try { localStorage.setItem(ROAD_VIS_KEY, JSON.stringify(roadVis)); } catch { /* storage blocked */ }
    set({ roadVis });
  },
  addRoads: (rs) => {
    if (!rs.length) return;
    let no = Object.values(get().roads).reduce((m, x) => Math.max(m, x.no), 0);
    const roads = { ...get().roads };
    for (const r of rs) {
      const id = newId('r');
      roads[id] = { ...r, id, no: ++no };
    }
    set({ roads });
  },
  removeRoad: (id) => {
    if (!get().roads[id]) return;
    const { [id]: _gone, ...rest } = get().roads;
    set({ roads: rest, roadSel: get().roadSel === id ? null : get().roadSel });
  },
  crs: initial.crs,
  setCrs: (c) => { if (c !== get().crs) set({ crs: c }); },
  design: initial.design,
  setDesign: (design) => {
    setActiveDesign(design);
    // a new structures object, so every drawing of the wires is worked out again
    set({ design, structures: { ...get().structures } });
  },
  crossings: initial.crossings,
  putCrossing: (c) => {
    const id = c.id ?? newId('x');
    set({ crossings: { ...get().crossings, [id]: { ...c, id } } });
  },
  removeCrossing: (id) => {
    const { [id]: _gone, ...rest } = get().crossings;
    set({ crossings: rest });
  },
  zones: initial.zones,
  putZone: (z) => {
    const id = z.id ?? newId('z');
    set({ zones: { ...get().zones, [id]: { ...z, id } } });
  },
  removeZone: (id) => {
    const { [id]: _gone, ...rest } = get().zones;
    set({ zones: rest });
  },
  notes: initial.notes,
  putNote: (n) => {
    const id = n.id ?? newId('n');
    set({ notes: { ...get().notes, [id]: { ...n, id } } });
  },
  removeNote: (id) => {
    const { [id]: _gone, ...rest } = get().notes;
    set({ notes: rest });
  },
  ground: initial.ground,
  setGround: (ground) => {
    setActiveGround(ground);
    // a new structures object, so the profile and the checks are worked out again
    set({ ground, structures: { ...get().structures } });
  },
  addLine: (items, link) => {
    const s = get();
    const structures = { ...s.structures };
    let spans = s.spans;
    let no = nextNo(structures);
    const builtAt = performance.now();
    const ids = items.map((p) => {
      const id = newId('s');
      structures[id] = { ...p, id, no: no++, builtAt, rotation: 0, manualRot: false };
      return id;
    });
    const failed: string[] = [];
    if (link) {
      for (let i = 1; i < ids.length; i++) {
        const A = structures[ids[i - 1]];
        const B = structures[ids[i]];
        const chk = checkLink(A, B, spans, s.voltage);
        if (!chk.ok) { failed.push(`${structureTag(A)} – ${structureTag(B)}: ${chk.reason}`); continue; }
        const id = newId('c');
        spans = { ...spans, [id]: { id, a: A.id, b: B.id, voltage: chk.voltage, slotsA: chk.slotsA, slotsB: chk.slotsB, builtAt } };
      }
    }
    const turned = reoriented(structures, spans, ids, true);
    set({ structures: turned, spans, network: computeNetwork(turned, spans) });
    return { ids, failed };
  },
  sheet: initial.sheet,
  setSheet: (p) => set({ sheet: { ...get().sheet, ...p } }),
  patchSpan: (id, p) => {
    const sp = get().spans[id];
    if (sp) set({ spans: { ...get().spans, [id]: { ...sp, ...p } } });
  },

  applySag: (design, p) => {
    setActiveDesign(design);
    const spans = { ...get().spans };
    for (const [id, c] of Object.entries(p)) if (spans[id]) spans[id] = { ...spans[id], ...c };
    set({ design, spans, structures: { ...get().structures } });
  },

  tool: 'select',
  buildDefId: null,
  voltage: 'v230',
  chainFrom: null,
  selected: null,
  multi: [],
  profileOf: null,
  overlays: loadOverlays(boot.projectId),
  addOverlay: (o) => set({ overlays: [...get().overlays, { ...o, id: newId('o'), items: o.items.map((it) => ({ ...it, id: newId('i') })) }] }),
  patchItem: (id, p) => {
    putBack();
    const now = get().overlays.flatMap((o) => o.items).find((it) => it.id === id);
    if (!now || (Object.keys(p) as (keyof typeof p)[]).every((k) => now[k] === p[k])) return;
    set({ overlays: get().overlays.map((o) => (o.items.some((it) => it.id === id) ? { ...o, items: o.items.map((it) => (it.id === id ? { ...it, ...p } : it)) } : o)) });
  },
  renameOverlay: (id, name) => {
    putBack();
    const v = folderName(name);
    if (v && get().overlays.some((o) => o.id === id && o.name !== v)) set({ overlays: get().overlays.map((o) => (o.id === id ? { ...o, name: v } : o)) });
  },
  copyItem: (id) => {
    putBack();
    const s = get();
    const o = s.overlays.find((q) => q.items.some((it) => it.id === id));
    if (!o) return null;
    const i = o.items.findIndex((it) => it.id === id);
    const copy = { ...o.items[i], id: newId('i'), name: `${o.items[i].name || '(unnamed)'} copy` };
    const place = s.explorer.place[keyOf('i', id)];
    set({
      overlays: s.overlays.map((q) => (q === o ? { ...o, items: [...o.items.slice(0, i + 1), copy, ...o.items.slice(i + 1)] } : q)),
      ...(place ? { explorer: { ...s.explorer, place: { ...s.explorer.place, [keyOf('i', copy.id)]: place } } } : {}),
    });
    return copy.id;
  },
  explorer: initial.explorer,
  treeOpen: initial.treeOpen,
  pick: null,
  picks: [],
  choose: (key) => {
    const [kind, id] = key ? splitKey(key) : ['', ''];
    const own = kind === 's' ? 'structure' : kind === 'c' ? 'span' : null;
    set({ selected: own ? { kind: own, id } : null, multi: [], roadSel: kind === 'r' ? id : null, pick: key && !own && kind !== 'r' ? key : null, picks: [] });
  },
  chooseMany: (list) => {
    const keys = [...new Set(list)];
    if (keys.length < 2) return get().choose(keys[0] ?? null);
    const sts = keys.every((k) => k[0] === 's') ? keys.map((k) => k.slice(2)) : null;
    set({ selected: sts ? { kind: 'structure', id: sts[sts.length - 1] } : null, multi: sts ?? [], roadSel: null, pick: null, picks: sts ? [] : keys });
  },
  toggleKey: (key) => {
    const now = selectedKeys(get());
    get().chooseMany(now.includes(key) ? now.filter((k) => k !== key) : [...now, key]);
  },
  setVisible: (keys, on) => {
    putBack();
    let s = get();
    const all = new Set(keys);
    const of = (kind: string) => keys.filter((k) => k[0] === kind).map((k) => k.slice(2));
    const next: Partial<State> = {};
    const own = keys.filter((k) => 'scx'.includes(k[0]) && !!s.explorer.hidden[k] === on);
    if (own.length) {
      const hidden = { ...s.explorer.hidden };
      for (const k of own) if (on) delete hidden[k]; else hidden[k] = true;
      next.explorer = { ...s.explorer, hidden };
    }
    const mine = of('r').filter((id) => s.roads[id]);
    // showing a road whose whole class is off turns the class on, and keeps its other roads hidden.
    // That part looks the same on the map and is no step to undo.
    const classes = new Set(on ? mine.map((id) => s.roads[id].cls).filter((c) => !s.roadVis[c]) : []);
    if (classes.size) {
      silently(() => set({ roads: Object.fromEntries(Object.entries(s.roads).map(([id, r]) => [id, classes.has(r.cls) ? { ...r, hidden: true } : r])) }));
      for (const c of classes) s.setRoadVis(c, true);
      // the steps already recorded are from when the class was off: going back to one must not reveal its roads
      for (const steps of [past, future]) {
        steps.forEach((q, i) => { steps[i] = { ...q, roads: Object.fromEntries(Object.entries(q.roads).map(([id, r]) => [id, classes.has(r.cls) ? { ...r, hidden: true } : r])) }; });
      }
      s = get();
    }
    const rs = mine.filter((id) => !!s.roads[id].hidden === on);
    if (rs.length) {
      next.roads = { ...s.roads };
      for (const id of rs) {
        const { hidden: _h, ...r } = s.roads[id];
        next.roads[id] = on ? r : { ...r, hidden: true };
      }
    }
    if (of('i').length) {
      const overlays = s.overlays.map((o) => {
        if (!o.items.some((it) => all.has(keyOf('i', it.id!)) && (o.visible && !it.hidden) !== on)) return o;
        const items = o.items.map((it) => {
          const { hidden: _h, ...rest } = it;
          return (all.has(keyOf('i', it.id!)) ? on : o.visible && !it.hidden) ? rest : { ...rest, hidden: true };
        });
        return { ...o, items, visible: items.some((it) => !('hidden' in it)) };
      });
      if (overlays.some((o, i) => o !== s.overlays[i])) next.overlays = overlays;
    }
    if (Object.keys(next).length) set(next);
  },
  putFolder: (f) => {
    putBack();
    const ex = get().explorer;
    const id = f.id ?? newId('f');
    const name = folderName(f.name) || 'New folder';
    // never into itself, nor into a folder that is not there
    const parent = f.parent && ex.folders[f.parent] && !foldersIn(ex, id).has(f.parent) ? f.parent : undefined;
    const now = ex.folders[id];
    if (now && now.name === name && now.parent === parent) return id;
    set({ explorer: { ...ex, folders: { ...ex.folders, [id]: { id, name, ...(parent ? { parent } : {}) } } } });
    return id;
  },
  moveTo: (keys, folder) => {
    putBack();
    const ex = get().explorer;
    if (folder && !ex.folders[folder]) return;
    const place = { ...ex.place };
    let lines = ex.lines;
    const folders = { ...ex.folders };
    const traced = keys.some((k) => k[0] === 'l') ? traceLines(get().structures, get().spans) : [];
    let changed = false;
    for (const k of keys) {
      const [kind, id] = splitKey(k);
      if (kind === 'f') {
        // never into itself
        if (!folders[id] || (folder && foldersIn(ex, id).has(folder)) || (folders[id].parent ?? null) === folder) continue;
        changed = true;
        const { parent: _p, ...f } = folders[id];
        folders[id] = folder ? { ...f, parent: folder } : f;
      } else if (kind === 'l') {
        const line = traced.find((l) => l.spans.includes(id));
        if (!line || (lineMeta(line.spans, line.first, lines).folder ?? null) === folder) continue;
        lines = setLineMeta(lines, line.spans, id, { folder: folder ?? undefined });
        changed = true;
      } else if ((place[k] ?? null) !== folder) {
        if (folder) place[k] = folder; else delete place[k];
        changed = true;
      }
    }
    if (changed) set({ explorer: { ...ex, place, lines, folders } });
  },
  removeFolder: (id) => {
    putBack();
    const ex = get().explorer;
    const f = ex.folders[id];
    if (!f) return;
    const up = f.parent;
    const { [id]: _gone, ...rest } = ex.folders;
    const folders = Object.fromEntries(Object.values(rest).map((q) => {
      if (q.parent !== id) return [q.id, q];
      const { parent: _p, ...top } = q;
      return [q.id, up ? { ...top, parent: up } : top];
    }));
    const place = Object.fromEntries(Object.entries(ex.place).flatMap(([k, at]) => (at !== id ? [[k, at]] : up ? [[k, up]] : [])));
    const lines: Record<string, LineMeta> = {};
    for (const [k, l] of Object.entries(ex.lines)) {
      const { folder, ...own } = l;
      const at = folder === id ? up : folder;
      if (at || own.name || own.length || own.insulators) lines[k] = { ...own, ...(at ? { folder: at } : {}) };
    }
    set({ explorer: { ...ex, folders, place, lines } });
  },
  removeObjects: (keys, folders = []) => {
    putBack();
    const of = (kind: string) => new Set(keys.filter((k) => k[0] === kind).map((k) => k.slice(2)));
    const without = <T,>(all: Record<string, T>, gone: Set<string>) => (gone.size ? Object.fromEntries(Object.entries(all).filter(([id]) => !gone.has(id))) : all);
    const s0 = get();
    const sts = of('s');
    const items = of('i');
    const spans: Record<string, Span> = {};
    const touched: string[] = [];
    const gone = of('c');
    for (const sp of Object.values(s0.spans)) {
      if (gone.has(sp.id) || sts.has(sp.a) || sts.has(sp.b)) touched.push(sp.a, sp.b);
      else spans[sp.id] = sp;
    }
    const left = touched.filter((id) => !sts.has(id));
    // the panel closes first: unsaved changes in it are put back before anything goes
    set({ selected: null, multi: [], roadSel: null, pick: null, picks: [], chainFrom: null, movingId: null, moveOrigin: null });
    const s = get();
    const net = sts.size || touched.length;
    const structures = net ? reoriented(without(s.structures, sts), spans, left, s.autoOrient) : s.structures;
    const overlays = items.size
      ? s.overlays.flatMap((o) => {
        const rest = o.items.filter((it) => !items.has(it.id!));
        return rest.length === o.items.length ? [o] : rest.length ? [{ ...o, items: rest, bounds: itemsBounds(rest)! }] : [];
      })
      : s.overlays;
    set({
      ...(net ? { structures, spans, network: computeNetwork(structures, spans) } : {}),
      roads: without(s.roads, of('r')), crossings: without(s.crossings, of('x')), zones: without(s.zones, of('z')), notes: without(s.notes, of('n')), overlays,
      ...(folders.length ? { explorer: { ...s.explorer, folders: without(s.explorer.folders, new Set(folders)) } } : {}),
    });
  },
  nameLine: (span, name) => {
    putBack();
    const ex = get().explorer;
    const line = traceLines(get().structures, get().spans).find((l) => l.spans.includes(span));
    const v = folderName(name);
    if (!line || (lineMeta(line.spans, line.first, ex.lines).name ?? '') === v) return;
    set({ explorer: { ...ex, lines: setLineMeta(ex.lines, line.spans, span, { name: v }) } });
  },
  setLineLength: (span, m) => {
    const ex = get().explorer;
    const line = traceLines(get().structures, get().spans).find((l) => l.spans.includes(span));
    if (!line || (lineMeta(line.spans, line.first, ex.lines).length ?? null) === m) return;
    set({ explorer: { ...ex, lines: setLineMeta(ex.lines, line.spans, lineMeta(line.spans, line.first, ex.lines).at, { length: m ?? undefined }) } });
  },
  setLineInsulators: (span, own) => {
    const ex = get().explorer;
    const line = traceLines(get().structures, get().spans).find((l) => l.spans.includes(span));
    if (line) set({ explorer: { ...ex, lines: setLineMeta(ex.lines, line.spans, lineMeta(line.spans, line.first, ex.lines).at, { insulators: readInsulators(own) }) } });
  },
  removeOverlay: (id) => {
    putBack();
    set({ overlays: get().overlays.filter((o) => o.id !== id) });
  },
  edit: null,
  history: { undo: 0, redo: 0 },
  saveEdit: () => {
    const s = get();
    if (s.edit) set({ edit: { id: s.edit.id, base: s.structures, hist: past.length }, alignUndo: null });
  },
  cancelEdit: () => {
    const s = get();
    if (!s.edit) return;
    const structures = committed(s);
    const moving = s.movingId === s.edit.id;
    const depth = s.edit.hist;
    silently(() =>
      set({
        structures, network: structures === s.structures ? s.network : computeNetwork(structures, s.spans),
        edit: { id: s.edit!.id, base: structures, hist: depth }, alignUndo: null,
        ...(moving ? { movingId: null, moveOrigin: null, tool: 'select' as Tool, selected: { kind: 'structure' as const, id: s.edit!.id } } : {}),
      }),
    );
    // the cancelled changes are not steps to undo any more
    dropStepsSince(depth, s);
  },
  renameStructure: (id, name) => {
    const s = get();
    const st = s.structures[id];
    if (!st) return;
    const v = name.trim().slice(0, MAX_NAME) || undefined;
    const structures = { ...s.structures, [id]: { ...st, name: v } };
    const edit = s.edit && s.edit.base[id] ? { id: s.edit.id, base: { ...s.edit.base, [id]: { ...s.edit.base[id], name: v } } } : s.edit;
    set({ structures, edit });
  },
  changeStructureType: (id, defId, immediate = false) => {
    const s = get();
    const st = s.structures[id];
    const def = DEF_BY_ID[defId];
    if (!st || !def || def.role !== 'line' || !defSupports(def, st.voltage) || st.defId === defId) return;
    const change = typePatch(st, defId);
    if (!change) return;
    const next: Structure = { ...st, ...change };
    const structures = { ...s.structures, [id]: next };
    const edit = immediate && s.edit && s.edit.base[id]
      ? { id: s.edit.id, base: { ...s.edit.base, [id]: { ...s.edit.base[id], ...change } } }
      : s.edit;
    set({ structures, network: computeNetwork(structures, s.spans), edit });
  },
  commitScheduleEdit: (id) => {
    const s = get();
    if (!s.edit) return;
    const ids = [id, ...neighbours(id, s.spans).map((n) => n.other)];
    const base = { ...s.edit.base };
    for (const k of ids) {
      if (s.structures[k] && base[k]) base[k] = { ...s.structures[k] };
    }
    set({ edit: { id: s.edit.id, base } });
  },
  movingId: null,
  moveOrigin: null,
  autoConnect: true,
  autoOrient: true,
  ghostRot: null,
  showWelcome: true,
  env: {
    wind: 0.35, rain: false, clouds: true, shadows: true,
    glow: true, flow: true, orbit: true, basemap: 'satellite', labels: true, row: true, centerline: true, towerNames: true, rowMinCenterM: loadRowMinCenter(), exaggeration: 1,
  },
  saveFailed: false,
  projects: boot.projects,
  projectId: boot.projectId,
  held: null,
  loads: 0,

  set: (p) => set(p),

  newProject: (name, start) => {
    flushSave();
    const now = Date.now();
    const p: ProjectMeta = { id: newId('p'), name: name.trim() || 'Untitled project', created: now, updated: now };
    const data: Saved = { ...EMPTY(), ...start };
    writeJson(projectKey(p.id), { version: 1, ...data });
    switchTo(p.id, [p, ...storedList()], data);
  },

  openProject: (id) => {
    if (id === get().projectId || !get().projects.some((p) => p.id === id)) return;
    flushSave();
    switchTo(id, storedList(), loadProjectData(id));
  },

  renameProject: (id, name) => {
    const projects = storedList().map((p) => (p.id === id ? { ...p, name: name.trim() || p.name } : p));
    set({ projects });
    writeJson(PROJECTS_KEY, { current: get().projectId, list: projects });
  },

  deleteProject: (id) => {
    void dropRevisions(id);
    const rest = storedList().filter((p) => p.id !== id);
    try {
      localStorage.removeItem(projectKey(id));
      localStorage.removeItem(overlayKey(id));
      localStorage.removeItem(rulerKey(id));
    } catch {
      /* storage unavailable */
    }
    if (id !== get().projectId) {
      set({ projects: rest });
      writeJson(PROJECTS_KEY, { current: get().projectId, list: rest });
      return;
    }
    window.clearTimeout(saveTimer); // don't write the deleted project back
    if (rest.length) switchTo(rest[0].id, rest, loadProjectData(rest[0].id));
    else {
      const now = Date.now();
      const p: ProjectMeta = { id: newId('p'), name: 'Untitled project', created: now, updated: now };
      writeJson(projectKey(p.id), { version: 1, ...EMPTY() });
      switchTo(p.id, [p], EMPTY());
    }
  },

  setTool: (t, defId = null) => {
    const s = get();
    // leaving a move in progress puts the structure back
    if (s.movingId && s.moveOrigin && t !== 'move') get().patchStructure(s.movingId, s.moveOrigin, true);
    let voltage = s.voltage;
    if ((t === 'build' || t === 'route') && defId) {
      const def = DEF_BY_ID[defId];
      if (def.voltages !== 'any' && !def.voltages.includes(voltage)) voltage = def.voltages[def.voltages.length - 1];
    }
    set({
      tool: t, buildDefId: t === 'build' || t === 'route' ? defId : null, voltage, movingId: null, moveOrigin: null, ghostRot: null,
      chainFrom: t === 'build' || t === 'connect' || t === 'route' ? (t === s.tool ? s.chainFrom : null) : null,
      selected: t === 'select' ? s.selected : null,
      pick: t === 'select' ? s.pick : null,
      picks: t === 'select' ? s.picks : [],
      multi: t === 'select' ? s.multi : [],
    });
  },

  setVoltage: (v) => {
    const s = get();
    const def = s.buildDefId ? DEF_BY_ID[s.buildDefId] : null;
    if (def && def.voltages !== 'any' && !def.voltages.includes(v)) return;
    set({ voltage: v, chainFrom: null });
  },

  setEnv: (p) => {
    if (p.rowMinCenterM != null) {
      p = { ...p, rowMinCenterM: Math.max(0, Number(p.rowMinCenterM) || 0) };
      try { localStorage.setItem(ROW_MIN_CENTER_KEY, String(p.rowMinCenterM)); } catch { /* storage blocked */ }
    }
    set({ env: { ...get().env, ...p } });
  },

  placeStructure: (s, builtAt = performance.now()) => {
    const id = newId('s');
    const structures = { ...get().structures, [id]: { ...s, id, builtAt, no: nextNo(get().structures) } };
    set({ structures, network: computeNetwork(structures, get().spans) });
    return id;
  },

  connect: (a, b, builtAt = performance.now()) => {
    const s = get();
    const A = s.structures[a];
    const B = s.structures[b];
    if (!A || !B) return 'Missing structure';
    const chk = checkLink(A, B, s.spans, s.voltage);
    if (!chk.ok) return chk.reason;
    const id = newId('c');
    const spans = { ...s.spans, [id]: { id, a, b, voltage: chk.voltage, slotsA: chk.slotsA, slotsB: chk.slotsB, builtAt } };
    const structures = reoriented(s.structures, spans, [a, b], s.autoOrient);
    set({ spans, structures, network: computeNetwork(structures, spans) });
    return null;
  },

  removeStructure: (id) => {
    const s = get();
    if (!s.structures[id]) return;
    const structures = { ...s.structures };
    delete structures[id];
    const spans: Record<string, Span> = {};
    const touched: string[] = [];
    for (const sp of Object.values(s.spans)) {
      if (sp.a === id || sp.b === id) touched.push(sp.a === id ? sp.b : sp.a);
      else spans[sp.id] = sp;
    }
    const st2 = reoriented(structures, spans, touched, s.autoOrient);
    set({
      structures: st2, spans, network: computeNetwork(st2, spans),
      selected: null, multi: s.multi.filter((x) => x !== id), chainFrom: s.chainFrom === id ? null : s.chainFrom,
      movingId: s.movingId === id ? null : s.movingId,
    });
  },

  removeStructures: (ids) => {
    const s = get();
    const gone = new Set(ids.filter((id) => s.structures[id]));
    if (!gone.size) return;
    const structures = { ...s.structures };
    gone.forEach((id) => delete structures[id]);
    const spans: Record<string, Span> = {};
    const touched: string[] = [];
    for (const sp of Object.values(s.spans)) {
      if (gone.has(sp.a) || gone.has(sp.b)) touched.push(gone.has(sp.a) ? sp.b : sp.a);
      else spans[sp.id] = sp;
    }
    const st2 = reoriented(structures, spans, touched.filter((id) => !gone.has(id)), s.autoOrient);
    set({
      structures: st2, spans, network: computeNetwork(st2, spans), selected: null, multi: [],
      chainFrom: s.chainFrom && gone.has(s.chainFrom) ? null : s.chainFrom,
      movingId: s.movingId && gone.has(s.movingId) ? null : s.movingId,
    });
  },

  toggleMulti: (id) => {
    const s = get();
    if (!s.structures[id]) return;
    // with something else selected as well, that stays
    if (s.picks.length || s.selected?.kind === 'span' || s.roadSel || s.pick) return s.toggleKey(keyOf('s', id));
    const base = s.multi.length ? s.multi : s.selected?.kind === 'structure' ? [s.selected.id] : [];
    const had = base.includes(id);
    const multi = had ? base.filter((x) => x !== id) : [...base, id];
    const primary = had ? multi[multi.length - 1] : id;
    set({ multi, selected: primary ? { kind: 'structure', id: primary } : null });
  },

  removeSpan: (id) => {
    const s = get();
    const sp = s.spans[id];
    if (!sp) return;
    const spans = { ...s.spans };
    delete spans[id];
    const structures = reoriented(s.structures, spans, [sp.a, sp.b], s.autoOrient);
    set({ spans, structures, network: computeNetwork(structures, spans), selected: null });
  },

  patchStructure: (id, p, reorientNeighbours = false) => {
    const s = get();
    const st = s.structures[id];
    if (!st) return;
    let structures = { ...s.structures, [id]: { ...st, ...p } };
    if (reorientNeighbours) {
      const ids = [id, ...neighbours(id, s.spans).map((n) => n.other)];
      structures = reoriented(structures, s.spans, ids, s.autoOrient);
    }
    set({ structures, network: computeNetwork(structures, s.spans) });
  },

  patchStructures: (p) => {
    const s = get();
    let structures = { ...s.structures };
    const ids = new Set<string>();
    for (const [id, patch] of Object.entries(p)) {
      if (!structures[id]) continue;
      structures[id] = { ...structures[id], ...patch };
      ids.add(id);
      neighbours(id, s.spans).forEach((n) => ids.add(n.other));
    }
    structures = reoriented(structures, s.spans, [...ids], s.autoOrient);
    set({ structures, network: computeNetwork(structures, s.spans) });
  },
  alignUndo: null,

  setElevs: (e) => {
    const s = get();
    let structures = s.structures;
    for (const [id, elev] of Object.entries(e)) {
      const st = structures[id];
      if (st && Math.abs(st.elev - elev) > (surveyedElev(st) != null ? 0 : 0.15)) {
        if (structures === s.structures) structures = { ...structures };
        structures[id] = { ...st, elev };
      }
    }
    // terrain re-sampling is housekeeping, not an undo step
    if (structures !== s.structures) silently(() => set({ structures }));
  },

  rotateSelected: (deg) => {
    const s = get();
    if (!s.movingId && s.multi.length > 1) {
      const p: Record<string, Partial<Structure>> = {};
      for (const id of s.multi) if (s.structures[id]) p[id] = { rotation: (s.structures[id].rotation + deg + 360) % 360, manualRot: true };
      get().patchStructures(p);
      return;
    }
    const id = s.movingId ?? (s.selected?.kind === 'structure' ? s.selected.id : null);
    if (id && s.structures[id]) {
      get().patchStructure(id, { rotation: (s.structures[id].rotation + deg + 360) % 360, manualRot: true });
    } else if (s.tool === 'build') {
      set({ ghostRot: (((s.ghostRot ?? 0) + deg) % 360 + 360) % 360 });
    }
  },

  clearAll: () => {
    setActiveGround([]);
    set({ structures: {}, spans: {}, roads: {}, crossings: {}, zones: {}, ground: [], notes: {}, roadSel: null, pick: null, picks: [], network: computeNetwork({}, {}), selected: null, multi: [], chainFrom: null, movingId: null });
  },

  exportSave: () => JSON.stringify({ version: 1, structures: get().structures, spans: get().spans, roads: get().roads, crs: get().crs, design: get().design, crossings: get().crossings, sheet: get().sheet, zones: get().zones, ground: get().ground, notes: get().notes, explorer: get().explorer, treeOpen: get().treeOpen, overlays: get().overlays }),

  importSave: (json) => {
    try {
      const file = JSON.parse(json);
      const d = sanitize(file);
      // backups made before drawings were in them leave the project's own drawings as they are
      const overlays = Array.isArray(file.overlays) ? readOverlays(file.overlays) : get().overlays;
      activate(d);
      // an open panel edit belongs to the old structures: closing it later must not put them back
      set({
        ...d, overlays, network: computeNetwork(d.structures, d.spans), selected: null, multi: [], edit: null, alignUndo: null,
        chainFrom: null, roadSel: null, pick: null, picks: [], movingId: null, moveOrigin: null,
      });
      return true;
    } catch {
      return false;
    }
  },
}));

setWindowProject(useStore.getState().projectId);

if (import.meta.env.DEV) (window as unknown as { __store: typeof useStore }).__store = useStore;

// autosave into the current project (debounced)
let saveTimer: number | undefined;
/** False when the browser had no room for the project's drawings. */
let drawingsSaved = true;

function saveNow() {
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  const s = useStore.getState();
  if (s.held) return;
  // unsaved info-panel edits are not written: closing the app discards them too
  const saved = writeJson(projectKey(s.projectId), { version: 1, structures: committed(s), spans: s.spans, roads: s.roads, crs: s.crs, design: s.design, crossings: s.crossings, sheet: s.sheet, zones: s.zones, ground: s.ground, notes: s.notes, explorer: s.explorer, treeOpen: s.treeOpen });
  const projects = storedList().map((p) => (p.id === s.projectId ? { ...p, updated: Date.now() } : p));
  useStore.setState({ projects, saveFailed: !saved || !drawingsSaved });
  writeJson(PROJECTS_KEY, { current: s.projectId, list: projects });
}

/**
 * The project list as it is stored now: another tab may have added, renamed or deleted one
 * since this tab read it. The project that is open here always stays in it.
 */
function storedList(): ProjectMeta[] {
  const { projects, projectId } = useStore.getState();
  const list: unknown = readJson(PROJECTS_KEY)?.list;
  if (!Array.isArray(list) || !list.length) return projects;
  const own = projects.find((p) => p.id === projectId);
  return !own || list.some((p) => p.id === projectId) ? list : [own, ...list];
}
window.addEventListener('storage', (e) => { if (e.key === PROJECTS_KEY) useStore.setState({ projects: storedList() }); });

/** What is stored of the open project, to see whether another tab changed it. */
const storedText = () => {
  const id = useStore.getState().projectId;
  try { return JSON.stringify([projectKey(id), overlayKey(id), `phgrid.rulers.${id}`].map((k) => localStorage.getItem(k))); } catch { return null; }
};
let heldText: string | null = null;

/** Stop saving from this tab because another one has the project. `save` = write what is pending first. */
export function holdProject(why: 'open' | 'taken', save: boolean) {
  if (save) flushSave();
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  heldText = save ? storedText() : null;
  useStore.setState({ held: why });
}
/** Carry on in this tab, with what the other one saved. */
export function resumeProject() {
  const { projectId: id, held } = useStore.getState();
  if (!held) return;
  let gone = false;
  try { gone = localStorage.getItem(projectKey(id)) == null; } catch { /* storage unavailable */ }
  if (gone || (heldText != null && heldText === storedText())) {
    // nothing changed there (undo and an open edit are kept), or it was deleted there: this copy is the only one
    useStore.setState({ held: null });
    if (gone) saveNow();
  } else switchTo(id, storedList(), loadProjectData(id));
}

/** Write any pending autosave right away (before switching projects). */
function flushSave() {
  if (saveTimer !== undefined) saveNow();
}

// ---------------------------------------------------------------- stored projects, for the account (core/cloud.ts)

export const savePending = flushSave;
/** The three texts a project is stored as in this browser. */
export interface Parts { project: string; overlays: string | null; rulers: string | null }
export function storedParts(id: string): Parts | null {
  try {
    const project = localStorage.getItem(projectKey(id));
    return project == null ? null : { project, overlays: localStorage.getItem(overlayKey(id)), rulers: localStorage.getItem(rulerKey(id)) };
  } catch {
    return null;
  }
}
/** Store a project, and list it if it is new. False (and everything as it was) when there is no room. */
export function storeParts(id: string, name: string, parts: Parts): boolean {
  const was = storedParts(id);
  const write = (p: Parts | null) => {
    for (const [key, v] of [[projectKey(id), p?.project], [overlayKey(id), p?.overlays], [rulerKey(id), p?.rulers]] as const) {
      if (v == null) localStorage.removeItem(key);
      else localStorage.setItem(key, v);
    }
  };
  try {
    write(parts);
  } catch {
    try { write(null); write(was); } catch { /* storage unavailable */ }
    return false;
  }
  const now = Date.now();
  const list = storedList();
  const projects = list.some((p) => p.id === id) ? list.map((p) => (p.id === id ? { ...p, name, updated: now } : p)) : [...list, { id, name, created: now, updated: now }];
  useStore.setState({ projects });
  return writeJson(PROJECTS_KEY, { current: useStore.getState().projectId, list: projects });
}
/** Whether the open project can be replaced now: nothing is being moved, edited or waiting in another tab. */
export function canReload() {
  const s = useStore.getState();
  return !s.held && !s.movingId && !s.chainFrom && !editDirty(s);
}
/** Show the open project again as it is stored. */
export function reloadProject() {
  const { projectId } = useStore.getState();
  switchTo(projectId, storedList(), loadProjectData(projectId));
}

function switchTo(id: string, projects: ProjectMeta[], data: Saved) {
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  switching = true;
  drawingsSaved = true;
  past.length = 0;
  future.length = 0;
  activate(data);
  useStore.setState({
    projects, projectId: id, held: null, loads: useStore.getState().loads + 1, ...data, network: computeNetwork(data.structures, data.spans), overlays: loadOverlays(id),
    selected: null, roadSel: null, pick: null, picks: [], multi: [], profileOf: null, edit: null, chainFrom: null, movingId: null, moveOrigin: null, tool: 'select', buildDefId: null, ghostRot: null, alignUndo: null,
    history: { undo: 0, redo: 0 },
  });
  switching = false;
  setWindowProject(id);
  writeJson(PROJECTS_KEY, { current: id, list: projects });
}
let switching = false;

// ---------------------------------------------------------------- undo / redo
// Every change to the network (structures and spans) is one step. A burst of
// changes from one action (a route placing many towers, a straighten, a bulk edit)
// is one step, and a whole move (pick up → drop) is one step. Background updates
// (terrain elevations) and project switches are not recorded.

type Snap = NetData & { overlays: Overlay[] };
const snapOf = (s: Snap): Snap => ({
  structures: s.structures, spans: s.spans, roads: s.roads, overlays: s.overlays, crs: s.crs, design: s.design, crossings: s.crossings, sheet: s.sheet, zones: s.zones, ground: s.ground, notes: s.notes, explorer: s.explorer,
});
const past: Snap[] = [];
const future: Snap[] = [];
const MAX_HISTORY = 100;
let quiet = false;
let lastPush = 0;

/** Run a store change that must not be recorded as an undo step. */
/** The explorer changes the project while a structure is on the move: the move ends first, where it began. */
function putBack() {
  const s = useStore.getState();
  if (!s.movingId) return;
  if (s.moveOrigin) s.patchStructure(s.movingId, s.moveOrigin, true);
  useStore.setState({ movingId: null, moveOrigin: null });
}

function silently(fn: () => void) {
  const q = quiet;
  quiet = true;
  try {
    fn();
  } finally {
    quiet = q;
  }
}

/** Whether the change under way is the app's own (undo, redo, terrain, another project), not a new step of the user's. */
export const isBackground = () => quiet || switching;

function publishHistory() {
  const h = useStore.getState().history;
  if (h.undo !== past.length || h.redo !== future.length) silently(() => useStore.setState({ history: { undo: past.length, redo: future.length } }));
}

function pushStep(snap: Snap) {
  past.push(snap);
  if (past.length > MAX_HISTORY) past.shift();
  future.length = 0;
  lastPush = performance.now();
  publishHistory();
}

/**
 * Drop the steps an unsaved panel edit recorded since it began, now that it is cancelled or
 * discarded (`s` = the state just before that). Other changes made meanwhile stay undoable.
 */
function dropStepsSince(depth: number | undefined, s: State) {
  if (depth == null || past.length <= depth) return;
  const steps = past.splice(depth);
  // each step without the edit: what then no longer differs from the next one was the edit's own
  const clean = [...steps, snapOf(s)].map((q) => ({ ...q, structures: committed({ structures: q.structures, edit: s.edit }) }));
  const same = (a: Snap, b: Snap) => (Object.keys(a) as (keyof Snap)[]).every((k) => (k === 'structures' ? sameStructures(a.structures, b.structures) : a[k] === b[k]));
  steps.forEach((_, i) => { if (!same(clean[i], clean[i + 1])) past.push(clean[i]); });
  publishHistory();
}
/** The same structures standing in the same places; what the panel edits is already put back. */
function sameStructures(a: Record<string, Structure>, b: Record<string, Structure>) {
  const ids = Object.keys(a);
  return a === b || (ids.length === Object.keys(b).length && ids.every((id) => b[id] && (a[id] === b[id] || JSON.stringify(a[id]) === JSON.stringify(b[id]))));
}

/** Restore a snapshot (undo / redo) and tidy anything that pointed at what changed. */
function restore(snap: Snap) {
  const s = useStore.getState();
  const sel = s.selected;
  const selOk = !sel || (sel.kind === 'structure' ? !!snap.structures[sel.id] : !!snap.spans[sel.id]);
  activate(snap);
  // changes in the open panel that this step did not touch are still unsaved
  const base = { ...snap.structures };
  let kept = false;
  if (s.edit) {
    for (const id of changedIds(s.edit.base, s.structures)) {
      const was = s.edit.base[id];
      if (!base[id] || DIRTY_FIELDS.some((f) => base[id][f] !== s.structures[id][f])) continue;
      base[id] = { ...base[id], ...Object.fromEntries(EDIT_FIELDS.map((f) => [f, was[f]])) };
      kept = true;
    }
  }
  silently(() =>
    useStore.setState({
      design: snap.design, crossings: snap.crossings, sheet: snap.sheet, zones: snap.zones, ground: snap.ground, notes: snap.notes, explorer: snap.explorer,
      structures: snap.structures, spans: snap.spans, network: computeNetwork(snap.structures, snap.spans),
      roads: snap.roads, overlays: snap.overlays, crs: snap.crs, roadSel: s.roadSel && snap.roads[s.roadSel] ? s.roadSel : null,
      selected: selOk ? sel : null, multi: s.multi.filter((id) => snap.structures[id]),
      movingId: null, moveOrigin: null, chainFrom: s.chainFrom && snap.structures[s.chainFrom] ? s.chainFrom : null,
      // otherwise the panel shows the restored state as saved
      edit: s.edit && snap.structures[s.edit.id] ? { id: s.edit.id, base, hist: kept ? Math.min(s.edit.hist ?? past.length, past.length) : past.length } : null,
      alignUndo: null,
    }),
  );
  publishHistory();
}

export function undo(): boolean {
  const s = useStore.getState();
  if (!past.length || s.movingId) return false;
  lastPush = 0; // what is done next is a step of its own
  future.push(snapOf(s));
  restore(past.pop()!);
  return true;
}

export function redo(): boolean {
  const s = useStore.getState();
  if (!future.length || s.movingId) return false;
  lastPush = 0;
  past.push(snapOf(s));
  restore(future.pop()!);
  return true;
}

useStore.subscribe((s, p) => {
  if (switching || quiet) return;
  // a move is one step: remember the network as it was when the structure was picked up
  if (s.movingId && !p.movingId) {
    pushStep(snapOf(p));
    return;
  }
  // a cancelled move put everything back: forget the step it recorded
  if (!s.movingId && p.movingId) {
    const top = past[past.length - 1];
    const a = top?.structures[p.movingId];
    const b = s.structures[p.movingId];
    if (a && b && a.lng === b.lng && a.lat === b.lat && a.rotation === b.rotation) { past.pop(); publishHistory(); }
    return;
  }
  if (s.movingId) return; // mid-drag
  if (s.structures === p.structures && s.spans === p.spans && s.roads === p.roads && s.overlays === p.overlays && s.crs === p.crs
    && s.design === p.design && s.crossings === p.crossings && s.sheet === p.sheet && s.zones === p.zones && s.ground === p.ground && s.notes === p.notes && s.explorer === p.explorer) return;
  if (performance.now() - lastPush < 250) { lastPush = performance.now(); return; } // same action
  pushStep(snapOf(p));
});

// A plain selection change (click, Esc, inspecting a span…) ends a multi-selection;
// toggleMulti changes both together, so it is left alone.
// Info-panel edit sessions follow the structure on show: one starts when a single
// structure is selected, and ends (discarding unsaved changes) when the panel goes
// away: closed, Esc, another selection, a multi-selection or a project switch.
useStore.subscribe((s, p) => {
  if (s.selected === p.selected && s.movingId === p.movingId && s.multi === p.multi && s.edit === p.edit) return;
  const shown = s.movingId ?? (s.selected?.kind === 'structure' && s.multi.length < 2 ? s.selected.id : null);
  if (s.edit && s.edit.id !== shown) {
    const restored = committed(s);
    const depth = s.edit.hist;
    silently(() =>
      useStore.setState({
        edit: null, alignUndo: null,
        ...(restored !== s.structures ? { structures: restored, network: computeNetwork(restored, s.spans) } : {}),
      }),
    );
    // the discarded changes are not steps to undo any more
    if (restored !== s.structures) dropStepsSince(depth, s);
  }
  const cur = useStore.getState();
  if (shown && !cur.edit && cur.structures[shown]) useStore.setState({ edit: { id: shown, base: cur.structures, hist: past.length } });
});

// one thing is selected at a time: a structure, span or road picked anywhere takes over
useStore.subscribe((s, p) => {
  const struct = s.selected && s.selected !== p.selected;
  const road = s.roadSel && s.roadSel !== p.roadSel;
  if ((struct || road) && s.pick && s.pick === p.pick) useStore.setState({ pick: null });
  if ((struct || road) && s.picks.length && s.picks === p.picks) useStore.setState({ picks: [] });
  if (struct && s.roadSel && s.roadSel === p.roadSel) useStore.setState({ roadSel: null });
  if (road && s.selected && s.selected === p.selected) useStore.setState({ selected: null, multi: [] });
});
// what was selected may be gone: deleted in a window of its own, or by undo
useStore.subscribe((s, p) => {
  if (!s.pick || (s.crossings === p.crossings && s.zones === p.zones && s.notes === p.notes && s.overlays === p.overlays && s.spans === p.spans && s.explorer === p.explorer)) return;
  const [kind, id] = splitKey(s.pick);
  if (kind === 'l' && s.spans[id] && (s.spans !== p.spans || s.explorer !== p.explorer)) {
    // the line may go by another span now: joined to another line, or named
    const line = traceLines(s.structures, s.spans).find((l) => l.spans.includes(id));
    const at = line && lineMeta(line.spans, line.first, s.explorer.lines).at;
    if (at && at !== id) useStore.setState({ pick: keyOf('l', at) });
    return;
  }
  const there = kind === 'x' ? s.crossings[id] : kind === 'z' ? s.zones[id] : kind === 'n' ? s.notes[id] : kind === 'l' ? s.spans[id] : kind === 'f' ? s.explorer.folders[id]
    : kind === 'o' ? s.overlays.some((o) => o.id === id && o.items.some((it) => !s.explorer.folders[s.explorer.place[keyOf('i', it.id!)]])) : kind === 'i' ? s.overlays.some((o) => o.items.some((it) => it.id === id)) : true;
  if (!there) useStore.setState({ pick: null });
});

// A line's name and folder are kept under one of its spans. When that span goes, they pass to
// the nearest span left of the same line (part of the same change, not a step of their own).
useStore.subscribe((s, p) => {
  if (switching || s.spans === p.spans) return;
  const gone = Object.keys(s.explorer.lines).filter((id) => !s.spans[id]);
  if (!gone.length) return;
  let lines = s.explorer.lines;
  const before = traceLines(p.structures, p.spans);
  for (const id of gone) {
    const line = before.find((l) => l.spans.includes(id));
    const own = line?.spans ?? [];
    // only what the line shows is passed on
    const meta = lineMeta(own, line?.first ?? id, lines);
    const at = own.indexOf(id);
    const left = own.filter((q) => s.spans[q]).sort((a, b) => Math.abs(own.indexOf(a) - at) - Math.abs(own.indexOf(b) - at))[0];
    if (left && meta.nameAt === id) lines = setLineMeta(lines, own, left, { name: meta.name });
    if (left && meta.folderAt === id) lines = setLineMeta(lines, own, left, { folder: meta.folder });
    if (left && meta.lengthAt === id) lines = setLineMeta(lines, own, left, { length: meta.length });
    if (left && meta.insulatorsAt === id) lines = setLineMeta(lines, own, left, { insulators: meta.insulators });
    const { [id]: _gone, ...rest } = lines;
    lines = rest;
  }
  silently(() => useStore.setState({ explorer: { ...s.explorer, lines } }));
});

useStore.subscribe((s, p) => {
  if (s.selected !== p.selected && s.multi === p.multi && s.multi.length) useStore.setState({ multi: [] });
  if (s.structures !== p.structures && s.multi.some((id) => !s.structures[id])) useStore.setState({ multi: s.multi.filter((id) => s.structures[id]) });
});

useStore.subscribe((s, p) => {
  if (switching || (s.structures === p.structures && s.spans === p.spans && s.roads === p.roads && s.crs === p.crs
    && s.design === p.design && s.crossings === p.crossings && s.sheet === p.sheet && s.zones === p.zones && s.ground === p.ground && s.notes === p.notes && s.explorer === p.explorer && s.treeOpen === p.treeOpen)) return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveNow, 600);
});
window.addEventListener('beforeunload', flushSave);

// the exports read the project's coordinate system
setActiveCrs(useStore.getState().crs);
setNet(useStore.getState);
useStore.subscribe((s, p) => { if (s.crs !== p.crs) setActiveCrs(s.crs); });

// road vertices attached to a structure follow it (part of the same change, not a step of their own)
useStore.subscribe((s, p) => {
  if (s.structures === p.structures) return;
  let roads: Record<string, Road> | null = null;
  for (const r of Object.values(s.roads)) {
    let changed = false;
    const pts = r.pts.map((q) => {
      if (!q.st) return q;
      const st = s.structures[q.st];
      if (!st) { changed = true; return { lng: q.lng, lat: q.lat }; } // structure removed: the vertex stays where it was
      if (st.lng === q.lng && st.lat === q.lat) return q;
      changed = true;
      return { ...q, lng: st.lng, lat: st.lat };
    });
    if (changed) (roads ??= { ...s.roads })[r.id] = { ...r, pts };
  }
  if (roads) silently(() => useStore.setState({ roads: roads! }));
});

// imported drawings are saved as soon as they change (they are not part of panel edits)
useStore.subscribe((s, p) => {
  if (switching || s.held || s.overlays === p.overlays) return;
  const before = drawingsSaved;
  drawingsSaved = true;
  if (s.overlays.length) drawingsSaved = writeJson(overlayKey(s.projectId), s.overlays);
  else {
    try {
      localStorage.removeItem(overlayKey(s.projectId));
    } catch {
      /* storage unavailable */
    }
  }
  if (before !== drawingsSaved) {
    // the title bar says whether everything is saved
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(saveNow, 600);
  }
});

/** Cursor read-out; kept in its own store so mouse movement does not re-render the whole UI. */
export interface Hud {
  lng: number;
  lat: number;
  elev: number;
  zoom: number;
  bearing: number;
  pitch: number;
  /** Camera eye altitude above sea level (m). */
  alt: number;
  msg: string;
  ok: boolean;
  fps: number;
  /** True while the camera slowly orbits a double-clicked structure or span. */
  orbiting: boolean;
}
export const useHud = create<Hud>()(() => ({ lng: 0, lat: 0, elev: 0, zoom: 5, bearing: 0, pitch: 0, alt: 0, msg: '', ok: true, fps: 0, orbiting: false }));
