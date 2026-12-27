import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { VOLTAGES } from '../catalog/voltages';
import { Condition, CONDITION_LABEL, hasCondition, hotKnown } from '../core/lineDesign';
import { keyOf } from '../core/explorer';
import { selectedKeys, useStore } from '../core/store';
import { retryClearance, useClearanceRefresh } from '../core/elevations';
import { loadTerrain, pointsBetween, sampleTerrain } from '../core/terrain';
import type { Selection } from '../core/types';
import { setProbe, setProbeLine, useMapStation } from '../map/profileProbe';
import { runtime } from '../map/runtime';
import { alongSpan, findCrossings } from '../network/crossings';
import { spansAt } from '../network/connectivity';
import { LineNote, NOTE_LABEL, NotedProfile, noteTitle, PlacedNote, tooClose, withNotes } from '../network/lineNotes';
import { chainage, computeProfile, lineRoute, pointOnLine, Profile } from '../network/profile';
import { pctText, surveyCoverage } from '../network/surveyed';
import { zonesOnSpans } from '../network/zones';
import { CrossingDialog } from './CrossingDialog';
import { openMenu } from './ContextMenu';
import { usePanelShown, useStoreWhile } from './dock/shown';
import { showMap, useLayout } from './layout';
import { useAim } from './locate';
import { setMark, useMark } from './mark';
import { objectItems } from './objectMenu';
import { LineSettings } from './LineSettings';
import { NoteDialog } from './NoteDialog';
import { conditionTitle, hotValues, markStation, pointAt } from './profile/at';
import { lineToOpen, selectionKey, stillCleared } from './profile/autoOpen';
import { ConditionChoice, ConditionLines, conditionState } from './profile/conditions';
import './profile/coverage.css';
import { blocksHeight, Frame, Grid, heightRange, layoutBlocks, OnStation, PlacedCrossing, ProfileLayers, SCREEN, StraightStrip, StructureBlocks, sxOf, syOf, textW } from './profile/draw';
import { labelHead, useProfileLabels } from './profile/labels';
import { MapStrip } from './profile/MapStrip';
import { MarkLine } from './profile/mark';
import { DEEP, kindsOf, NoteSwatch, undergroundText } from './profile/notes';
import './profile/profile.css';
import { SpotBar, SpotButton, SpotDraw, SpotFacts, useSpot } from './profile/Spot';
import { CONDITIONS, Flag, setProfileView, useProfileView, ZOOMS } from './profile/view';
import { bandRows, ZoneBand, zoneRuns } from './profile/zones';
import { SheetsView } from './sheets/Sheets';
import { ZoneDialog } from './ZoneDialog';
import { Icon } from './Icons';

// Plan and profile panel: the ground along the whole line with every structure and wire,
// the clearance line and the lines it crosses, over a map or straight plan strip. Hover
// for chainage and heights, with a live marker at the same place on the map; click a span
// or a structure to select it, double-click to go there on the map. "Sheets" shows the same
// drawing cut into A3 sheets. The wires can be drawn hot, everyday or cold; the ground
// clearance is always judged hot, where they hang lowest.

const U = 10.5;
const PAD = 46;
/** Clear space before the first and after the last structure (px). */
const END = 16;
/** Room the panel needs before the map strip and data blocks are drawn as well (px). */
const TALL = 380;
const SHOW: { id: Flag; label: string; tall?: boolean }[] = [
  { id: 'wires', label: 'All conductors' },
  { id: 'clearance', label: 'Clearance line' },
  { id: 'crossings', label: 'Line crossings' },
  { id: 'zones', label: 'Land use zones' },
  { id: 'notes', label: 'Trees, roads and notes' },
  { id: 'blocks', label: 'Structure data', tall: true },
  { id: 'map', label: 'Satellite map strip', tall: true },
];

type Adding = 'crossing' | 'zone' | 'note';
const ADD: { id: Adding; label: string; title: string }[] = [
  { id: 'crossing', label: 'Add crossing', title: 'Mark another power line that crosses this one' },
  { id: 'zone', label: 'Add land use', title: 'Mark a road, railway, farm or other land use under the line' },
  { id: 'note', label: 'Add note', title: 'Mark a tree, building, road, river or underground part' },
];

/** What was selected when Clear was pressed, and in which opened project. Kept here, so moving the panel does not forget it. */
let cleared: { key: string; loads: number } | null = null;

export function ProfilePanel() {
  const shown = usePanelShown('profile');
  const sel = useStore((s) => s.profileOf);
  const structures = useStoreWhile(shown, (s) => s.structures);
  const spans = useStoreWhile(shown, (s) => s.spans);
  const selected = useStore((s) => s.selected);
  const pickedKeys = useStore((s) => selectedKeys(s).join('\n'));
  const pickedIds = useMemo(() => new Set(pickedKeys.split('\n').filter((k) => k[0] === 's' || k[0] === 'c').map((k) => k.slice(2))), [pickedKeys]);
  const manual = useStoreWhile(shown, (s) => s.crossings);
  const zones = useStoreWhile(shown, (s) => s.zones);
  const allNotes = useStoreWhile(shown, (s) => s.notes);
  const survey = useStoreWhile(shown, (s) => s.ground);
  const design = useStoreWhile(shown, (s) => s.design);
  const crs = useStore((s) => s.crs);
  const view = useProfileView();
  const box = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const cache = useRef(new Map<string, (number | null)[]>());
  const [size, setSize] = useState({ w: 900, h: 180 });
  const [scroll, setScroll] = useState(0);
  const terrainTick = useClearanceRefresh((s) => s.completed);
  const [loading, setLoading] = useState(false);
  /** Chainage under the cursor (m), or null. */
  const [hoverX, setHoverX] = useState<number | null>(null);
  const [settings, setSettings] = useState(false);
  /** Waiting for a click on the drawing: where another line crosses, where a land use starts and ends, or where a tree stands. */
  const [adding, setAdding] = useState<Adding | null>(null);
  /** The start of a new land use zone, once clicked (m). */
  const [zoneFrom, setZoneFrom] = useState<number | null>(null);
  const [zone, setZone] = useState<{ id?: string; x0?: number; x1?: number } | null>(null);
  const [noteAt, setNoteAt] = useState<{ id?: string; x0?: number; x1?: number } | null>(null);
  const [crossing, setCrossing] = useState<{ id?: string; x: number; z: number; ground: number } | null>(null);

  // measure the drawing area once it is on screen (it isn't until a profile is opened)
  const drawing = sel != null && view.mode === 'profile';
  const route = useMemo(() => (sel ? lineRoute(sel, structures, spans, spansAt(spans)) : null), [sel, structures, spans]);
  const routeKey = route?.join(',') ?? '';
  const loads = useStore((s) => s.loads);
  /** The line that was opened without being asked for: the camera stays where it is. */
  const byItself = useRef<Selection | null>(null);
  useEffect(() => {
    if (route) { cleared = null; return; }
    const key = cleared?.loads === loads ? stillCleared(cleared.key, selected) : null;
    if (key == null) cleared = null;
    const next = lineToOpen({ shown, open: false, cleared: key, selected, structures, spans });
    if (!next) return;
    byItself.current = next;
    useStore.getState().set({ profileOf: next });
  }, [shown, route, selected, structures, spans, loads]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const fit = () => {
      if (!el.clientWidth) return;
      const [w, h] = [Math.max(320, el.clientWidth), el.clientHeight];
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    };
    fit();
    // before it is painted, so there is never a frame at the old size; and a second look, because the
    // legend under a tall drawing takes some of its room
    const ro = new ResizeObserver(() => { flushSync(fit); flushSync(fit); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [drawing, !!route]);

  /** Load the terrain under the whole line, then redraw. */
  const readGround = async () => {
    if (!route) return;
    const pts = route.map((id) => structures[id]).filter(Boolean);
    setLoading(true);
    await loadTerrain(pts.slice(1).flatMap((p, i) => pointsBetween(pts[i], p)));
    cache.current.clear();
    setLoading(false);
    retryClearance();
  };

  const wasShown = useRef(shown);
  const lastSel = useRef(sel);
  // Bring the whole line into view once, and read the ground along it.
  useEffect(() => {
    const map = runtime.map;
    if (!route || !map) return;
    const pts = route.map((id) => structures[id]).filter(Boolean);
    const lngs = pts.map((p) => p.lng);
    const lats = pts.map((p) => p.lat);
    const b = map.getBounds();
    const inView = pts.every((p) => b.contains([p.lng, p.lat])) && map.getZoom() >= 11;
    void readGround();
    // leave the camera alone while the map or this panel is out of sight, and for what was changed meanwhile
    const late = shown && !wasShown.current && sel === lastSel.current;
    lastSel.current = sel;
    const quiet = sel === byItself.current;
    byItself.current = null;
    if (quiet || inView || late || useLayout.getState().full || !box.current?.offsetParent) return;
    runtime.nav?.interrupt();
    map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: 50, maxZoom: 16, duration: 900 });
  }, [routeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { wasShown.current = shown; }, [shown]);

  const compute = (at: Condition) => (route
    ? computeProfile(route, structures, spans, (lng, lat) => sampleTerrain({ lng, lat }), cache.current, { at, zones: zonesOnSpans(structures, spans, zones) })
    : null);
  /** The line at its most sag: what the clearance is judged by, whatever is drawn. */
  const hot: Profile | null = useMemo(() => compute('hot'), [route, structures, spans, zones, design, survey, terrainTick, crs]); // eslint-disable-line react-hooks/exhaustive-deps
  const cold = useMemo(() => !!hot?.spans.some((s) => hasCondition(spans[s.id], 'cold')), [hot, spans]);
  /** The condition drawn. The remembered choice waits while this line has no cold values. */
  const at: Condition = view.at === 'cold' && !cold ? 'hot' : view.at;
  const profile: Profile | null = useMemo(() => (at === 'hot' ? hot : compute(at)), [hot, at]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The line at each condition, for drawing several at once; only while that is asked for. */
  const several = view.also.length > 0;
  const each = useMemo(() => (several && hot ? { hot, everyday: at === 'everyday' ? profile : compute('everyday'), cold: at === 'cold' ? profile : compute('cold') } : null), [several, hot, profile, at]); // eslint-disable-line react-hooks/exhaustive-deps

  const spotting = useSpot({ hot, route, shown: shown && view.mode === 'profile', svg: svgRef, tick: terrainTick });

  const labels = useProfileLabels(profile, structures);
  const noted: NotedProfile | null = useMemo(() => hot && withNotes(hot, structures, allNotes), [hot, structures, allNotes]);
  const notes = view.notes ? noted?.notes : undefined;

  /** The crossings of this line, at their distance along it, in each condition that is used. */
  const crossingsAt = useMemo(() => {
    const on = new Map(hot?.spans.map((s) => [s.id, s]));
    const find = (when: Condition): PlacedCrossing[] => findCrossings(structures, spans, manual, when).flatMap((c) => {
      const s = on.get(c.span);
      return s ? [{ ...c, x: s.x0 + alongSpan(c, spans[c.span], structures, s.from) }] : [];
    });
    const base = find('hot');
    const tightest = cold ? find('cold') : [];
    return { hot: base, cold: tightest, drawn: at === 'hot' ? base : at === 'cold' ? tightest : find(at) };
  }, [hot, cold, at, structures, spans, manual, design]); // eslint-disable-line react-hooks/exhaustive-deps

  const hover = useMemo(() => (profile && hot && hoverX != null ? { ...pointAt(profile, hoverX), judged: pointAt(hot, hoverX).pt } : null), [profile, hot, hoverX]);

  const coverage = useMemo(() => hot && surveyCoverage(hot), [hot]);
  const hotSet = useMemo(() => (hot ? hotValues(hot, spans, design) : 'none'), [hot, spans, design]);
  /** Whether the clearance under the cursor is a true hot one. */
  const hoverHot = !!hover && !!spans[hover.span.id] && hotKnown(spans[hover.span.id], 'cond', design);

  // the marker on the map follows the cursor along the drawing
  useEffect(() => {
    if (!hover?.judged.known) return setProbe(null);
    const { span: s, judged: pt, t } = hover;
    setProbe({
      from: s.from, to: s.to, t, below: pt.clear < pt.need, unsure: !hoverHot,
      label: `Ch ${chainage(pt.x)}`, clearance: `Clearance ${pt.clear.toFixed(1)} m${!hoverHot ? ' at everyday sag, hot not evaluated' : at === 'hot' ? '' : ' hot'}`,
    });
  }, [hover, hoverHot, at]);
  useEffect(() => () => setProbe(null), []);

  // and the pointer over this line on the map shows its station here
  const followed = shown && view.mode === 'profile' ? route : null;
  useEffect(() => { setProbeLine(followed?.flatMap((id) => structures[id] ?? []) ?? []); }, [followed, structures]);
  useEffect(() => () => setProbeLine([]), []);
  const onMap = useMapStation((s) => s.at);
  const wasOnMap = useRef(false);
  useEffect(() => {
    const s = onMap && hot?.spans.find((q) => q.from === onMap.from && q.to === onMap.to);
    if (s) setHoverX(s.x0 + s.length * onMap.t);
    else if (wasOnMap.current) setHoverX(null);
    wasOnMap.current = !!s;
  }, [onMap, hot]);

  useEffect(() => {
    setZoneFrom(null);
    if (!adding) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setAdding(null); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [adding]);

  // ---------------------------------------------------------------- scales
  const length = profile?.length ?? 1;
  const inner = size.w - 2 * PAD;
  // an underground part is drawn past the end of the line, so it gets more room there
  const roomAt = (end: 'start' | 'end') => (notes?.ends.some((e) => e.end === end)
    ? Math.max(END, Math.min(inner * 0.3, Math.max(...notes.ends.filter((e) => e.end === end).flatMap((e) => undergroundText(e.note)).map((t) => textW(t, U))) + U * 3)) : END);
  const endL = roomAt('start');
  const ends = endL + roomAt('end');
  const fitK = (inner - ends) / (length || 1);
  /** Pixels per metre along the line; a chosen scale assumes the usual 96 pixels an inch. */
  const k = view.zoom ? 3779.5 / view.zoom : fitK;
  const total = length * k + ends + 2 * PAD;
  const wide = view.zoom > 0 && total > size.w + 1;
  const from = wide ? Math.min(scroll, total - size.w) : 0;
  const x0 = (from - endL) / k;
  const x1 = x0 + inner / k;

  // keep the same place in the middle when the scale changes
  const centre = useRef(0);
  const lastK = useRef(k);
  if (lastK.current === k) centre.current = (x0 + x1) / 2;
  useLayoutEffect(() => {
    lastK.current = k;
    const el = scroller.current;
    if (!el) return;
    el.scrollLeft = wide ? (centre.current - inner / k / 2) * k + endL : 0;
    setScroll(el.scrollLeft);
  }, [k, wide]); // eslint-disable-line react-hooks/exhaustive-deps

  // asked for from another view: bring that structure to the middle when the drawing is wider than the panel
  const aim = useAim((s) => s.profile);
  const met = useRef(0);
  useEffect(() => {
    const st = aim && aim.n !== met.current && profile?.stations.find((q) => q.id === aim.id);
    if (!st || !scroller.current) return;
    met.current = aim.n;
    scroller.current.scrollLeft = wide ? st.x * k + endL - inner / 2 : 0;
    setScroll(scroller.current.scrollLeft);
  }, [aim, profile, k, wide]); // eslint-disable-line react-hooks/exhaustive-deps

  // the place of a check: brought to the middle once, when it is marked and the drawing is wider than the panel
  const mark = useMark((s) => s.mark);
  const markX = mark && hot ? markStation(mark, hot, spans) : null;
  const metMark = useRef<typeof mark>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!mark) metMark.current = null;
    if (!mark || markX == null || !shown || !el || metMark.current === mark) return;
    metMark.current = mark;
    if (!wide) return;
    el.scrollLeft = markX * k + endL - inner / 2;
    setScroll(el.scrollLeft);
  }, [mark, markX, shown, k, wide, view.mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const marked = markX != null && shown && view.mode === 'profile';
  // Esc removes it, unless Esc has something else to end: a window, a menu, a field, a tool or adding
  useEffect(() => {
    if (!marked) return;
    let free = false;
    // looked at before anything else has acted on the key
    const look = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const s = useStore.getState();
      const el = e.target instanceof Element ? e.target : null;
      free = s.tool === 'select' && !s.movingId && !s.chainFrom && !document.querySelector('[aria-modal=true]') && !el?.closest('input:not([type=checkbox]), textarea, select, [contenteditable=true], [role=menu]');
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && free && !e.defaultPrevented) setMark(null); };
    window.addEventListener('keydown', look, true);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', look, true); window.removeEventListener('keydown', key); };
  }, [marked]);

  const close = () => {
    cleared = { key: selectionKey(selected), loads };
    useStore.getState().set({ profileOf: null });
  };
  /** The line to offer when none is picked: the selected one, else the first drawn. */
  const suggestion = (): Selection | null => {
    if (selected && lineRoute(selected, structures, spans, spansAt(spans))) return selected;
    const first = Object.keys(spans)[0];
    return first ? { kind: 'span', id: first } : null;
  };

  if (!route || !profile || !hot || !coverage) {
    return (
      <div className="profile dock-empty" ref={box}>
        <p>{Object.keys(spans).length ? 'Pick a tower, pole or span on a line, then open its profile.' : 'Connect two structures to see the ground profile and conductor clearance between them.'}</p>
        {suggestion() && <button className="btn" onClick={() => useStore.getState().set({ profileOf: suggestion() })}>{selected && lineRoute(selected, structures, spans, spansAt(spans)) ? 'Show the selected line' : 'Show the first line'}</button>}
      </div>
    );
  }

  const W = size.w;
  const H = Math.max(150, size.h);
  const tall = H >= TALL;
  const mapStrip = tall && view.map;
  const stripH = mapStrip ? Math.round(Math.max(90, Math.min(260, H * 0.27))) : 50;
  const marks = view.crossings ? crossingsAt.drawn : [];
  const runs = view.zones ? zoneRuns(profile, tall ? 3 : 1) : [];
  let [lo, hi] = heightRange(profile, x0, x1, marks, notes?.placed);
  if (mark?.z && markX != null && markX >= x0 && markX <= x1) { lo = Math.min(lo, ...mark.z); hi = Math.max(hi, ...mark.z); }
  lo = Math.floor((lo - 1) / 5) * 5;
  hi += Math.max(20, hi - lo) * 0.12;
  if (hi - lo < 20) hi = lo + 20;
  const f: Frame = { x0, x1, left: PAD, right: W - PAD, z0: lo, z1: hi, top: 6, bottom: H - stripH - U * 1.6 - 4, u: U, pal: SCREEN };
  const blocks = tall && view.blocks ? layoutBlocks(f, profile, structures, crs, 2) : null;
  if (blocks) f.top = blocksHeight(blocks.lanes, U) + 2;
  // labels of several lines, or large ones, get room above the highest structure
  const head = Math.min(labelHead(labels, profile) * U, (f.bottom - f.top) * 0.4);
  if (head) f.z1 += ((f.z1 - f.z0) * head) / (f.bottom - f.top - head);
  // the land use band gets room of its own below the ground
  const foot = bandRows(runs) * U;
  if (foot) f.z0 -= ((f.z1 - lo) * foot) / Math.max(foot, f.bottom - f.top - foot);
  // and an underground part needs some below its end structure
  const deep = notes?.ends.map((e) => profile.stations[e.end === 'end' ? profile.stations.length - 1 : 0]).filter((s) => s.x >= x0 && s.x <= x1) ?? [];
  if (deep.length) {
    const room = f.bottom - f.top;
    const need = Math.min(room * 0.5, DEEP * U + foot);
    f.z0 = Math.min(f.z0, (Math.min(...deep.map((s) => s.ground)) * room - need * f.z1) / (room - need));
  }
  const sx = sxOf(f);
  const sy = syOf(f);
  const stripY = H - stripH;

  const first = profile.stations[0];
  const last = profile.stations[profile.stations.length - 1];
  const volts = [...new Set(profile.spans.map((s) => VOLTAGES[s.voltage].label))].join(' / ');
  const mc = hot.minClear;
  const incomplete = hot.spans.some((s) => s.incomplete);
  const noHot = hot.spans.filter((s) => !spans[s.id] || !hotKnown(spans[s.id], 'cond', design));
  const allCold = hot.spans.every((s) => hasCondition(spans[s.id], 'cold') && hasCondition(spans[s.id], 'cold', 'gw'));
  /** Said beside a figure that is not of the condition drawn. */
  const judgedHot = at === 'hot' || hotSet !== 'all' ? '' : ' hot';
  /** Said of the least clearance when it is not, or not everywhere, a hot one. */
  const notHot = !mc || hotSet === 'all' ? '' : hotSet === 'none' ? 'at everyday sag, hot not evaluated'
    : `${noHot.includes(hot.spans[mc.span]) ? 'at everyday sag, ' : ''}hot not evaluated on ${noHot.length} of ${hot.spans.length} spans`;
  // a line above ours comes nearest when the wires are cold and tight, so both ends count
  const low = { hot: crossingsAt.hot.filter((c) => c.low), cold: crossingsAt.cold.filter((c) => c.low) };
  const tight = new Set([...low.hot, ...low.cold].map((c) => c.key)).size;
  const tightWhen = cold ? ` ${[low.hot.length && (hotSet === 'none' ? 'everyday' : 'hot'), low.cold.length && 'cold'].filter(Boolean).join(' and ')}` : '';

  /** Station under the cursor, also past the ends of the line. */
  const stationAt = (e: React.MouseEvent) => {
    const m = svgRef.current?.getScreenCTM();
    return m ? x0 + (((e.clientX - m.e) / m.a - f.left) / (f.right - f.left)) * (x1 - x0) : 0;
  };
  /** Station and height under the cursor. */
  const placeAt = (e: React.MouseEvent) => {
    const m = svgRef.current?.getScreenCTM();
    if (!m) return null;
    const x = stationAt(e);
    const y = (e.clientY - m.f) / m.d;
    return x < 0 || x > profile.length ? null : { x, z: f.z0 + ((f.bottom - y) / (f.bottom - f.top)) * (f.z1 - f.z0) };
  };
  /** Bring the clicked place on the line into view (structures have their own click). */
  const click = (e: React.MouseEvent) => {
    if (spotting.click(e, stationAt(e))) return;
    const spot = placeAt(e);
    if (!spot) return;
    if (adding === 'crossing') {
      setAdding(null);
      setCrossing({ ...spot, ground: pointAt(profile, spot.x).pt.ground });
      return;
    }
    if (adding === 'zone') {
      if (zoneFrom == null) return setZoneFrom(spot.x);
      setAdding(null);
      setZone({ x0: Math.min(zoneFrom, spot.x), x1: Math.max(zoneFrom, spot.x) });
      return;
    }
    if (adding === 'note') {
      setAdding(null);
      setNoteAt({ x0: spot.x });
      return;
    }
    setHoverX(spot.x);
    // the span there; the map stays where it is (double-click goes there)
    const s = useStore.getState();
    const key = keyOf('c', pointAt(profile, spot.x).span.id);
    if (e.ctrlKey || e.metaKey) s.toggleKey(key); else s.choose(key);
  };
  const pick: OnStation = (id, e) => {
    const s = useStore.getState();
    if (e.ctrlKey || e.metaKey) s.toggleMulti(id); else s.choose(keyOf('s', id));
  };
  /** Bring what was double-clicked into view on the map. */
  const visit = (e: React.MouseEvent) => {
    if (adding || (spotting.on && spotting.mode === 'add')) return;
    const st = (e.target as Element).closest<SVGElement>('[data-st]')?.dataset.st;
    const spot = placeAt(e);
    const p = st ? structures[st] : spot && pointOnLine(profile, structures, spot.x);
    if (!p) return;
    runtime.nav?.interrupt();
    runtime.map?.easeTo({ center: [p.lng, p.lat], zoom: Math.max(runtime.map.getZoom(), 15.5), duration: 800 });
  };
  const menu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (adding) return setAdding(null);
    const spot = placeAt(e);
    const st = (e.target as Element).closest<SVGElement>('[data-st]')?.dataset.st;
    const key = st ? keyOf('s', st) : spot && keyOf('c', pointAt(profile, spot.x).span.id);
    if (key && !selectedKeys(useStore.getState()).includes(key)) useStore.getState().choose(key);
    const p = spot && pointOnLine(profile, structures, spot.x);
    openMenu({ x: e.clientX, y: e.clientY }, [
      ...(key ? objectItems(key, 'profile') : []), null,
      ...(spot && p ? [
        { icon: 'crossing' as const, label: 'Add a crossing line here…', run: () => setCrossing({ ...spot, ground: pointAt(profile, spot.x).pt.ground }) },
        { icon: 'note' as const, label: 'Add a note here…', run: () => { setProfileView({ notes: true }); setNoteAt({ x0: spot.x }); } },
        { icon: 'target' as const, label: 'Show this place on the map', run: () => { showMap(); runtime.nav?.interrupt(); runtime.map?.easeTo({ center: [p.lng, p.lat], zoom: Math.max(runtime.map.getZoom(), 15.5), duration: 800 }); } },
        null,
      ] : []),
      { icon: 'plus', label: 'Larger scale', off: view.zoom === ZOOMS[ZOOMS.length - 1] ? 'This is the largest' : undefined, run: () => step(1) },
      { icon: 'fit', label: 'Fit the line', off: view.zoom ? undefined : 'It fits already', run: () => setProfileView({ zoom: 0 }) },
    ]);
  };
  const editNote = (n: LineNote, q?: PlacedNote) => setNoteAt({ id: n.id, x0: q?.x0, x1: q?.x1 });
  const step = (d: number) => {
    const i = Math.max(0, Math.min(ZOOMS.length - 1, ZOOMS.indexOf(view.zoom) + d));
    setProfileView({ zoom: ZOOMS[i] });
  };
  const download = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.removeAttribute('class');
    clone.setAttribute('font-family', 'Segoe UI, Arial, sans-serif');
    clone.querySelectorAll('.pp-hover').forEach((n) => n.remove());
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('width', String(W)); bg.setAttribute('height', String(H)); bg.setAttribute('fill', '#ffffff');
    clone.insertBefore(bg, clone.firstChild);
    // the theme's colours only exist in the app: use print-friendly ones in the file
    const ink: Record<string, string> = { text: '#222', muted: '#555', hair: '#ddd', line: '#999', bg: '#fff', accent: '#0b63c5', bad: '#d9534f' };
    const xml = new XMLSerializer().serializeToString(clone).replace(/var\(--([a-z]+)\)/g, (_, n) => ink[n] ?? '#333');
    const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `Plan and profile ${first.tag}-${last.tag}${at === 'hot' ? '' : ` ${at}`}.svg`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  const hx = hover ? sx(hover.pt.x) : 0;
  const hoverOn = hover && hover.pt.x >= x0 && hover.pt.x <= x1;
  /** The pointer is on the map, at a part of the line that is not in view here. */
  const away = hover && !hoverOn && onMap ? (hover.pt.x < x0 ? `← Ch ${chainage(hover.pt.x)}` : `Ch ${chainage(hover.pt.x)} →`) : null;
  /** Structures and marks are not pressed by themselves while something is added or placed. */
  const taken = !!adding || spotting.on;

  return (
    <div className="profile" ref={box}>
      <div className="dock-bar pp-bar">
        <div className="seg pp-mode" role="group" aria-label="Show">
          {(['profile', 'sheets'] as const).map((m) => (
            <button key={m} className={view.mode === m ? 'on' : ''} aria-pressed={view.mode === m} onClick={() => { setAdding(null); setProfileView({ mode: m }); }} title={m === 'sheets' ? 'A3 sheets to print or save as PDF' : 'The whole line on screen'}>
              <Icon name={m === 'profile' ? 'profile' : 'sheets'} /> {m === 'profile' ? 'Profile' : 'Sheets'}
            </button>
          ))}
        </div>
        <div className="pp-title">
          <b>{first.tag} → {last.tag}</b>
        </div>
        <span className="tb-gap" />
        {view.mode === 'profile' && (
          <>
            <div className="seg pp-at" role="group" aria-label="Wires drawn at">
              {CONDITIONS.map((c) => {
                const off = c === 'cold' && !cold;
                const lacks = c === 'hot' && hotSet !== 'all';
                return (
                  <button
                    key={c} className={`${at === c ? 'on' : ''}${lacks ? ' pp-nohot' : ''}`} aria-label={lacks ? `Hot, ${hotSet === 'none' ? '' : 'some '}hot values missing` : undefined} aria-pressed={at === c} disabled={off} onClick={() => setProfileView({ at: c })}
                    title={off ? 'No cold values are entered for this line. Add them in Design criteria.' : `${conditionTitle(c, hotSet)}${c === 'cold' && !allCold ? ' Wires without a cold value are drawn at the everyday sag.' : ''}`}
                  >
                    {CONDITION_LABEL[c]}{lacks && <Icon name="warning" />}
                  </button>
                );
              })}
            </div>
            <span className="pp-zoom">
              <button className="btn" onClick={() => step(-1)} disabled={!view.zoom} aria-label="Smaller scale" title="Zoom out along the line">−</button>
              <select value={view.zoom} onChange={(e) => setProfileView({ zoom: Number(e.target.value) })} aria-label="Scale along the line">
                {ZOOMS.map((z) => <option key={z} value={z}>{z ? `1:${z.toLocaleString('en-US')}` : 'Fit line'}</option>)}
              </select>
              <button className="btn" onClick={() => step(1)} disabled={view.zoom === ZOOMS[ZOOMS.length - 1]} aria-label="Larger scale" title="Zoom in along the line">+</button>
            </span>
            <ViewMenu tall={tall} shut={close} refresh={() => void readGround()} download={download} note={(c) => conditionState(hot, spans, design, c)} />
            <SpotButton s={{ ...spotting, toggle: (v) => { setAdding(null); spotting.toggle(v); } }} />
            <AddMenu
              adding={adding} cancel={() => setAdding(null)}
              add={(what) => { spotting.toggle(false); if (what !== 'crossing') setProfileView(what === 'zone' ? { zones: true } : { notes: true }); setAdding(what); }}
            />
          </>
        )}
        <button className="btn" onClick={() => setSettings(true)} title="Names, wire heights and ground levels of the structures of this line, and its sag worked out from tension"><Icon name="settings" /> Line settings</button>
      </div>
      <div className="pp-line">
      <p className="pp-stats muted">
        {volts} · {(profile.length / 1000).toFixed(2)} km · {profile.stations.length} structures
        {' · '}<span title="Share of the length where the ground is surveyed. The rest is read from the terrain model and drawn dashed.">ground {pctText(coverage)} surveyed</span>
        {mc && (
          <> · {incomplete ? 'clearance at worst known point' : 'min. clearance'}{judgedHot} <span className={hot.below ? 'bad' : notHot || !mc.pt.surveyed ? 'pp-warn' : incomplete ? '' : 'ok'}>{mc.pt.clear.toFixed(1)} m</span> at {chainage(mc.pt.x)}{hot.spans.some((s) => s.zones.length) && ` (needs ${mc.pt.need} m)`}{notHot && <span className={hot.below ? 'bad' : 'pp-warn'}>, {notHot}</span>}</>
        )}
        {mc && !mc.pt.surveyed && <span className="pp-warn" title="The ground level there is read from the terrain model"> · not surveyed there</span>}
        {hot.below > 0 && <span className="bad"> · {hot.below} span{hot.below > 1 ? 's' : ''} below clearance{judgedHot}</span>}
        {tight > 0 && <span className="bad"> · {tight} crossing{tight > 1 ? 's' : ''} too close{tightWhen}</span>}
        {loading ? <span className="waiting" role="status"> · reading terrain…</span> : incomplete && <span className="bad"> · Clearance incomplete. Missing ground or wire data. Check elevations or refresh terrain.</span>}
      </p>
      {marked && <button className="btn" onClick={() => setMark(null)} title={`Remove the mark: ${mark!.label}`}>Clear mark</button>}
      </div>
      {view.mode === 'sheets' ? <SheetsView profile={noted ?? hot} structures={structures} spans={spans} crossings={crossingsAt.hot} /> : (
        <>
          {adding === 'zone' && (
            <p className="pp-adding" role="status">
              {zoneFrom == null ? 'Click the drawing where the land use starts.' : `Starts at ${chainage(zoneFrom, 1)}. Now click where it ends.`} Esc cancels.
              <button className="btn" onClick={() => { setAdding(null); setZone({ x0: zoneFrom ?? undefined }); }}>Type the stations</button>
            </p>
          )}
          {adding === 'crossing' && <p className="pp-adding" role="status">Click the drawing where the other line&apos;s wire crosses. You can correct the station and height next. Esc cancels.</p>}
          {adding === 'note' && (
            <p className="pp-adding" role="status">
              Click the drawing where it is, or where it starts. Esc cancels.
              <button className="btn" onClick={() => { setAdding(null); setNoteAt({}); }}>Type the station</button>
            </p>
          )}
          {spotting.on && <SpotBar s={spotting} />}
          <div className="pp-scroll" style={wide || size.h < 150 ? undefined : { overflow: 'hidden' }} ref={scroller} onScroll={(e) => setScroll(e.currentTarget.scrollLeft)} onWheel={(e) => { if (wide && !e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY; }}>
            <div style={{ width: wide ? total : '100%', height: '100%' }}>
              <svg ref={svgRef} className={`pp-svg${adding ? ' adding' : ''}${spotting.on ? ' spotting' : ''}`} tabIndex={spotting.on ? 0 : undefined} aria-label={spotting.on ? 'Profile. The left and right arrow keys move the selected structure.' : undefined} viewBox={`0 0 ${W} ${H}`} width={W} height={H} onPointerDown={(e) => spotting.down(e, stationAt(e))} onPointerMove={(e) => { spotting.move(e, stationAt(e)); setHoverX(placeAt(e)?.x ?? null); }} onPointerUp={(e) => spotting.up(e, stationAt(e))} onPointerCancel={spotting.abort} onPointerLeave={() => { spotting.leave(); setHoverX(null); }} onClick={click} onDoubleClick={visit} onContextMenu={menu}>
                {blocks && <StructureBlocks f={f} y={2} layout={blocks} />}
                <Grid f={f} km />
                <ProfileLayers f={f} p={profile} o={{
                  wires: view.wires, clearance: view.clearance, crossings: marks, lengths: mapStrip, judge: hot, at: at === 'hot' ? undefined : at, foot,
                  notes, objectGap: design.objectGap, onNote: taken ? undefined : editNote,
                  selected: pickedIds, labels, coverage,
                  onStation: taken ? undefined : pick,
                  onCrossing: taken ? undefined : (c) => { if (c.manual) setCrossing({ id: c.manual, x: c.x, z: c.z, ground: pointAt(profile, c.x).pt.ground }); },
                }} />
                <ZoneBand f={f} runs={runs} onZone={taken ? undefined : (z) => setZone({ id: z.id, x0: z.x0, x1: z.x1 })} />
                {each && <ConditionLines f={f} by={each} show={view.also} drawn={at} spans={spans} design={design} />}
                {adding === 'zone' && zoneFrom != null && <line className="pp-hover" x1={sx(zoneFrom)} x2={sx(zoneFrom)} y1={f.top} y2={f.bottom} stroke="var(--accent)" strokeWidth={2} pointerEvents="none" />}
                {mapStrip
                  ? <MapStrip f={f} box={{ x: PAD, y: stripY, w: W - 2 * PAD, h: stripH - 2 }} p={profile} structures={structures} spans={spans} crossings={marks} notes={notes} px={1.5} onStation={pick} onNote={adding ? undefined : editNote} labels={labels} selected={pickedIds} />
                  : <StraightStrip f={f} y={stripY + 26} p={profile} onStation={pick} labels={labels} selected={pickedIds} />}
                {mark && markX != null && markX >= x0 && markX <= x1 && <MarkLine f={f} x={markX} mark={mark} />}
                <SpotDraw f={f} s={spotting} p={profile} />
                {away && <text className="pp-hover pp-away" fontSize={U} x={hover!.pt.x < x0 ? f.left + 6 : f.right - 6} y={(f.top + f.bottom) / 2} textAnchor={hover!.pt.x < x0 ? 'start' : 'end'}>{away}</text>}
                {hoverOn && !spotting.live && (
                  <g className="pp-hover" pointerEvents="none">
                    <line className="pp-cursor" x1={hx} x2={hx} y1={f.top} y2={f.bottom} />
                    <circle cx={hx} cy={sy(hover.pt.cond)} r={3} className="pp-hover-cond" />
                    <circle cx={hx} cy={sy(hover.pt.ground)} r={3} fill="#c9a26b" />
                    <foreignObject x={hx > W - 210 ? hx - 190 : hx + 10} y={f.top + 4} width={180} height={170}>
                      <div className="pp-tip">
                        <b>Ch {chainage(hover.pt.x, 1)}</b>
                        <span>{hover.pt.known ? 'Ground' : 'Estimated ground'} {hover.pt.ground.toFixed(1)} m</span>
                        <span>{hover.pt.surveyed ? 'Surveyed' : hover.pt.known ? 'Terrain model' : 'Not surveyed'} (span {pctText(coverage.spans.get(hover.span.id) ?? coverage)} surveyed)</span>
                        <span>Conductor {hover.pt.cond.toFixed(1)} m{at !== 'hot' && ` ${at}`}</span>
                        {hover.pt.known && at !== 'hot' && <span>Clearance {at} {hover.pt.clear.toFixed(1)} m</span>}
                        {!hover.judged.known ? <span className="bad">Clearance unavailable</span> : <span className={hover.judged.clear < hover.judged.need ? 'bad' : hoverHot ? 'ok' : 'pp-warn'}>
                          Clearance{at !== 'hot' && hoverHot && ' hot'} {hover.judged.clear.toFixed(1)} m (needs {hover.judged.need} m)
                          {!hoverHot && <><br />At everyday sag, hot not evaluated</>}
                        </span>}
                      </div>
                    </foreignObject>
                  </g>
                )}
              </svg>
            </div>
          </div>
          <SpotFacts s={spotting} top={scroller.current?.offsetTop ?? 0} right={!!spotting.live && sx(spotting.live.x) < W / 2} />
          {tall && <div className="pp-legend muted">
            <span><i className="lg-ground" /> Ground, surveyed</span>
            <span><i className="lg-ground model" /> Ground, terrain model</span>
            <span><i className="lg-cond" style={{ background: VOLTAGES[profile.spans[0]?.voltage]?.color }} /> Conductors, {at !== 'hot' ? at : { all: 'hot', some: 'hot where a value is set', none: 'everyday sag' }[hotSet]}</span>
            <span><i className="lg-gw" /> Earth wire / OPGW</span>
            {view.clearance && <span><i className="lg-clear" /> Clearance line{hotSet === 'none' ? ', everyday sag' : hotSet === 'some' ? ', hot where a value is set' : judgedHot && `,${judgedHot}`}: ground must stay below it</span>}
            {runs.length > 0 && <span><i className="lg-zone" /> Land use and its clearance</span>}
            {kindsOf(notes).map((n) => (
              <span key={n}>
                <svg className="lg-note" width={16} height={11} aria-hidden="true"><NoteSwatch kind={n} x={0} y={0} w={16} h={11} u={U} pal={SCREEN} /></svg>
                {' '}{n === 'underground' ? 'Underground, not to scale' : n === 'other' ? 'Other note' : NOTE_LABEL[n]}
              </span>
            ))}
            {notes?.placed.some((q) => tooClose(q, design.objectGap)) && <span className="bad">In red: less than {design.objectGap} m below the conductor</span>}
            <span>Vertical scale exaggerated</span>
            {tall && view.blocks && !blocks && <span>Structures are too close together for their data at this scale: zoom in to see it</span>}
          </div>}
        </>
      )}
      {settings && <LineSettings profile={profile} onClose={() => setSettings(false)} />}
      {crossing && <CrossingDialog profile={profile} structures={structures} at={crossing} onClose={() => setCrossing(null)} />}
      {zone && <ZoneDialog profile={profile} structures={structures} at={zone} onClose={() => setZone(null)} />}
      {noteAt && <NoteDialog profile={hot} structures={structures} at={noteAt} onClose={() => setNoteAt(null)} />}
    </div>
  );
}

/** A small window under its button. Esc or a click elsewhere closes it. `tall` is how much height it needs (px). */
function useDrop(tall: number) {
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!at) return;
    const off = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) {
        // back to the button that opened it
        if (e instanceof KeyboardEvent) { e.stopPropagation(); ref.current?.querySelector('button')?.focus(); }
        setAt(null);
      }
    };
    window.addEventListener('pointerdown', off, true);
    window.addEventListener('keydown', off, true);
    return () => { window.removeEventListener('pointerdown', off, true); window.removeEventListener('keydown', off, true); };
  }, [at]);
  const open = (e: React.MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    setAt(at ? null : { top: Math.max(8, Math.min(r.bottom + 3, window.innerHeight - tall)), right: Math.max(8, Math.min(window.innerWidth - r.right, window.innerWidth - 230)) });
  };
  return { ref, at, open, close: () => setAt(null) };
}

/** What can be added to the drawing. While a click on it is awaited, the button takes that back. */
function AddMenu({ adding, add, cancel }: { adding: Adding | null; add: (what: Adding) => void; cancel: () => void }) {
  const { ref, at, open, close } = useDrop(130);
  const button = useRef<HTMLButtonElement>(null);
  const items = () => [...ref.current!.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  useEffect(() => { if (at) items()[0]?.focus(); }, [at]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') return close();
    const all = items();
    const i = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: (i + 1) % all.length, ArrowUp: (i - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key];
    if (to == null) return;
    e.preventDefault();
    all[to].focus();
  };
  const drop = (what: Adding) => { close(); button.current?.focus(); add(what); };
  return (
    <span ref={ref}>
      {adding
        ? <button ref={button} className="btn on" onClick={cancel}>Cancel adding</button>
        : <button ref={button} className="btn" aria-haspopup="menu" aria-expanded={!!at} onClick={open}><Icon name="plus" /> Add <Icon name="chevron" turn="down" /></button>}
      {at && (
        <div className="pp-show pp-add panel" style={at} role="menu" aria-label="Add to the drawing" onKeyDown={key}>
          {ADD.map((a) => <button key={a.id} type="button" role="menuitem" tabIndex={-1} className="btn" title={a.title} onClick={() => drop(a.id)}>{a.label}</button>)}
        </div>
      )}
    </span>
  );
}

/** What the drawing shows, and what to do with it. */
function ViewMenu({ tall, refresh, download, shut, note }: { tall: boolean; /** Leave this line, so another can be chosen. */ shut: () => void; refresh: () => void; download: () => void; note: (at: Condition) => { n: number; note: string } }) {
  const view = useProfileView();
  const { ref, at, open, close } = useDrop(480);
  return (
    <span ref={ref}>
      <button className="btn" aria-expanded={!!at} onClick={open}><Icon name="eye" /> View <Icon name="chevron" turn="down" /></button>
      {at && (
        <div className="pp-show panel" style={at}>
          {SHOW.map((s) => (
            <label key={s.id}>
              <input type="checkbox" checked={view[s.id]} onChange={(e) => setProfileView({ [s.id]: e.target.checked })} />
              {s.label}
            </label>
          ))}
          <ConditionChoice value={view.also} onChange={(also) => setProfileView({ also })} note={note} />
          {!tall && <p className="muted small">Structure data and the map strip need a taller panel. Open the Plan and profile view tab to see them.</p>}
          <div className="pp-show-do">
            <button className="btn" onClick={() => { close(); refresh(); }} title="Read the terrain along the line again"><Icon name="terrain" /> Refresh terrain</button>
            <button className="btn" onClick={() => { close(); download(); }} title="Download the drawing as an SVG image">Download SVG</button>
            <button className="btn" onClick={() => { close(); shut(); }} title="Empty this panel. The line itself stays">Close this line</button>
          </div>
        </div>
      )}
    </span>
  );
}
