import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { VOLTAGES } from '../catalog/voltages';
import { useStore } from '../core/store';
import { loadTerrain, pointsBetween, sampleTerrain } from '../core/terrain';
import type { Selection } from '../core/types';
import { setProbe } from '../map/profileProbe';
import { runtime } from '../map/runtime';
import { alongSpan, findCrossings } from '../network/crossings';
import { chainage, computeProfile, lineRoute, pointOnLine, Profile, ProfilePoint, ProfileSpan } from '../network/profile';
import { CrossingDialog } from './CrossingDialog';
import { useLayout } from './layout';
import { LineSettings } from './LineSettings';
import { blocksHeight, Frame, Grid, heightRange, layoutBlocks, PlacedCrossing, ProfileLayers, SCREEN, StraightStrip, StructureBlocks, sxOf, syOf } from './profile/draw';
import { MapStrip } from './profile/MapStrip';
import { Flag, setProfileView, useProfileView, ZOOMS } from './profile/view';
import { SheetsView } from './sheets/Sheets';

// Plan and profile panel: the ground along the whole line with every structure and wire,
// the clearance line and the lines it crosses, over a map or straight plan strip. Hover
// for chainage and heights, with a live marker at the same place on the map; click to
// bring that place into view, or a structure to select it. "Sheets" shows the same
// drawing cut into A3 sheets.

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
  { id: 'blocks', label: 'Structure data', tall: true },
  { id: 'map', label: 'Satellite map strip', tall: true },
];

export function ProfilePanel() {
  const sel = useStore((s) => s.profileOf);
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const selected = useStore((s) => s.selected);
  const manual = useStore((s) => s.crossings);
  const design = useStore((s) => s.design);
  const crs = useStore((s) => s.crs);
  const view = useProfileView();
  const box = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const cache = useRef(new Map<string, (number | null)[]>());
  const [size, setSize] = useState({ w: 900, h: 180 });
  const [scroll, setScroll] = useState(0);
  const [terrainTick, setTerrainTick] = useState(0);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  /** Chainage under the cursor (m), or null. */
  const [hoverX, setHoverX] = useState<number | null>(null);
  const [settings, setSettings] = useState(false);
  /** Waiting for a click on the drawing where another line crosses. */
  const [adding, setAdding] = useState(false);
  const [crossing, setCrossing] = useState<{ id?: string; x: number; z: number; ground: number } | null>(null);

  // measure the drawing area once it is on screen (it isn't until a profile is opened)
  const drawing = sel != null && view.mode === 'profile';
  const route = useMemo(() => (sel ? lineRoute(sel, structures, spans) : null), [sel, structures, spans]);
  const routeKey = route?.join(',') ?? '';
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const fit = () => { if (el.clientWidth) setSize({ w: Math.max(320, el.clientWidth), h: el.clientHeight }); };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [drawing, !!route]);

  /** Load the terrain under the whole line, then redraw. */
  const readGround = async () => {
    if (!route) return;
    const pts = route.map((id) => structures[id]).filter(Boolean);
    setLoading(true);
    const ok = await loadTerrain(pts.slice(1).flatMap((p, i) => pointsBetween(pts[i], p)));
    cache.current.clear();
    setFailed(!ok);
    setLoading(false);
    setTerrainTick((t) => t + 1);
  };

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
    // leave the camera alone while the map or this panel is out of sight
    if (inView || useLayout.getState().full || !box.current?.offsetParent) return;
    runtime.nav?.interrupt();
    map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: 50, maxZoom: 16, duration: 900 });
  }, [routeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const profile: Profile | null = useMemo(() => {
    if (!route) return null;
    return computeProfile(route, structures, spans, (lng, lat) => sampleTerrain({ lng, lat }), cache.current);
  }, [route, structures, spans, terrainTick, crs]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The crossings of this line, at their distance along it. */
  const crossings = useMemo((): PlacedCrossing[] => {
    if (!profile) return [];
    const at = new Map(profile.spans.map((s) => [s.id, s]));
    return findCrossings(structures, spans, manual).flatMap((c) => {
      const s = at.get(c.span);
      return s ? [{ ...c, x: s.x0 + alongSpan(c, spans[c.span], structures, s.from) }] : [];
    });
  }, [profile, structures, spans, manual, design]); // eslint-disable-line react-hooks/exhaustive-deps

  const hover = useMemo(() => (profile && hoverX != null ? pointAt(profile, hoverX) : null), [profile, hoverX]);

  // the marker on the map follows the cursor along the drawing
  useEffect(() => {
    if (!hover) return setProbe(null);
    const { span: s, pt, t } = hover;
    setProbe({
      from: s.from, to: s.to, t, below: pt.clear < s.target,
      label: `Ch ${chainage(pt.x)}`, clearance: `Clearance ${pt.clear.toFixed(1)} m`,
    });
  }, [hover]);
  useEffect(() => () => setProbe(null), []);

  useEffect(() => {
    if (!adding) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setAdding(false); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [adding]);

  // ---------------------------------------------------------------- scales
  const length = profile?.length ?? 1;
  const inner = size.w - 2 * PAD;
  const fitK = (inner - 2 * END) / (length || 1);
  /** Pixels per metre along the line; a chosen scale assumes the usual 96 pixels an inch. */
  const k = view.zoom ? 3779.5 / view.zoom : fitK;
  const total = length * k + 2 * END + 2 * PAD;
  const wide = view.zoom > 0 && total > size.w + 1;
  const from = wide ? Math.min(scroll, total - size.w) : 0;
  const x0 = (from - END) / k;
  const x1 = x0 + inner / k;

  // keep the same place in the middle when the scale changes
  const centre = useRef(0);
  const lastK = useRef(k);
  if (lastK.current === k) centre.current = (x0 + x1) / 2;
  useLayoutEffect(() => {
    lastK.current = k;
    const el = scroller.current;
    if (!el) return;
    el.scrollLeft = wide ? (centre.current - inner / k / 2) * k + END : 0;
    setScroll(el.scrollLeft);
  }, [k, wide]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => useStore.getState().set({ profileOf: null });
  /** The line to offer when none is picked: the selected one, else the first drawn. */
  const suggestion = (): Selection | null => {
    if (selected && lineRoute(selected, structures, spans)) return selected;
    const first = Object.keys(spans)[0];
    return first ? { kind: 'span', id: first } : null;
  };

  if (!route || !profile) {
    return (
      <div className="profile dock-empty" ref={box}>
        <p>{Object.keys(spans).length ? 'Pick a tower, pole or span on a line, then open its profile.' : 'Connect two structures to see the ground profile and conductor clearance between them.'}</p>
        {suggestion() && <button className="btn" onClick={() => useStore.getState().set({ profileOf: suggestion() })}>{selected && lineRoute(selected, structures, spans) ? 'Show the selected line' : 'Show the first line'}</button>}
      </div>
    );
  }

  const W = size.w;
  const H = Math.max(150, size.h);
  const tall = H >= TALL;
  const mapStrip = tall && view.map;
  const stripH = mapStrip ? Math.round(Math.max(90, Math.min(260, H * 0.27))) : 50;
  const marks = view.crossings ? crossings : [];
  let [lo, hi] = heightRange(profile, x0, x1, marks);
  lo = Math.floor((lo - 1) / 5) * 5;
  hi += Math.max(20, hi - lo) * 0.12;
  if (hi - lo < 20) hi = lo + 20;
  const f: Frame = { x0, x1, left: PAD, right: W - PAD, z0: lo, z1: hi, top: 6, bottom: H - stripH - U * 1.6 - 4, u: U, pal: SCREEN };
  const blocks = tall && view.blocks ? layoutBlocks(f, profile, structures, crs, 2) : null;
  if (blocks) f.top = blocksHeight(blocks.lanes, U) + 2;
  const sx = sxOf(f);
  const sy = syOf(f);
  const stripY = H - stripH;

  const first = profile.stations[0];
  const last = profile.stations[profile.stations.length - 1];
  const volts = [...new Set(profile.spans.map((s) => VOLTAGES[s.voltage].label))].join(' / ');
  const mc = profile.minClear;
  const tight = crossings.filter((c) => c.low).length;

  /** Station and height under the cursor. */
  const placeAt = (e: React.MouseEvent) => {
    const m = svgRef.current?.getScreenCTM();
    if (!m) return null;
    const x = x0 + (((e.clientX - m.e) / m.a - f.left) / (f.right - f.left)) * (x1 - x0);
    const y = (e.clientY - m.f) / m.d;
    return x < 0 || x > profile.length ? null : { x, z: f.z0 + ((f.bottom - y) / (f.bottom - f.top)) * (f.z1 - f.z0) };
  };
  /** Bring the clicked place on the line into view (structures have their own click). */
  const click = (e: React.MouseEvent) => {
    const at = placeAt(e);
    if (!at) return;
    if (adding) {
      setAdding(false);
      setCrossing({ ...at, ground: pointAt(profile, at.x).pt.ground });
      return;
    }
    setHoverX(at.x);
    const p = pointOnLine(profile, structures, at.x);
    runtime.nav?.interrupt();
    runtime.map?.easeTo({ center: [p.lng, p.lat], duration: 700 });
  };
  const pick = (id: string) => {
    const st = useStore.getState().structures[id];
    if (!st) return;
    useStore.getState().set({ selected: { kind: 'structure', id }, multi: [] });
    runtime.nav?.interrupt();
    runtime.map?.easeTo({ center: [st.lng, st.lat], zoom: Math.max(runtime.map.getZoom(), 15.5), duration: 800 });
  };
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
    a.download = `Plan and profile ${first.tag}-${last.tag}.svg`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  const hx = hover ? sx(hover.pt.x) : 0;
  const hoverOn = hover && hover.pt.x >= x0 && hover.pt.x <= x1;

  return (
    <div className="profile" ref={box}>
      <div className="dock-bar">
        <div className="seg pp-mode" role="group" aria-label="Show">
          {(['profile', 'sheets'] as const).map((m) => (
            <button key={m} className={view.mode === m ? 'on' : ''} aria-pressed={view.mode === m} onClick={() => { setAdding(false); setProfileView({ mode: m }); }} title={m === 'sheets' ? 'A3 sheets to print or save as PDF' : 'The whole line on screen'}>
              {m === 'profile' ? 'Profile' : 'Sheets'}
            </button>
          ))}
        </div>
        <div className="pp-title">
          <b>{first.tag} → {last.tag}</b>
        </div>
        <span className="tb-gap" />
        {view.mode === 'profile' && (
          <>
            <span className="pp-zoom">
              <button className="btn" onClick={() => step(-1)} disabled={!view.zoom} aria-label="Smaller scale" title="Zoom out along the line">−</button>
              <select value={view.zoom} onChange={(e) => setProfileView({ zoom: Number(e.target.value) })} aria-label="Scale along the line">
                {ZOOMS.map((z) => <option key={z} value={z}>{z ? `1:${z.toLocaleString('en-US')}` : 'Fit line'}</option>)}
              </select>
              <button className="btn" onClick={() => step(1)} disabled={view.zoom === ZOOMS[ZOOMS.length - 1]} aria-label="Larger scale" title="Zoom in along the line">+</button>
            </span>
            <ViewMenu tall={tall} refresh={() => void readGround()} download={download} />
            <button className={`btn${adding ? ' on' : ''}`} aria-pressed={adding} onClick={() => setAdding(!adding)} title="Mark another power line that crosses this one">{adding ? 'Cancel' : 'Add crossing'}</button>
          </>
        )}
        <button className="btn" onClick={() => setSettings(true)} title="Sag constants, clearances, structure heights and surveyed elevations">Line settings</button>
        <button className="btn" onClick={close} title="Clear this profile">Clear</button>
      </div>
      <p className="pp-stats muted">
        {volts} · {(profile.length / 1000).toFixed(2)} km · {profile.stations.length} structures
        {mc && (
          <> · min. clearance <span className={profile.below ? 'bad' : 'ok'}>{mc.pt.clear.toFixed(1)} m</span> at {chainage(mc.pt.x)}</>
        )}
        {profile.below > 0 && <span className="bad"> · {profile.below} span{profile.below > 1 ? 's' : ''} below clearance</span>}
        {tight > 0 && <span className="bad"> · {tight} crossing{tight > 1 ? 's' : ''} too close</span>}
        {loading ? <span> · reading terrain…</span> : failed && <span className="bad"> · some terrain could not be loaded</span>}
      </p>
      {view.mode === 'sheets' ? <SheetsView profile={profile} structures={structures} spans={spans} crossings={crossings} /> : (
        <>
          {adding && <p className="pp-adding" role="status">Click the drawing where the other line&apos;s wire crosses. You can correct the station and height next. Esc cancels.</p>}
          <div className="pp-scroll" ref={scroller} onScroll={(e) => setScroll(e.currentTarget.scrollLeft)} onWheel={(e) => { if (wide && !e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY; }}>
            <div style={{ width: wide ? total : '100%', height: '100%' }}>
              <svg ref={svgRef} className={`pp-svg${adding ? ' adding' : ''}`} viewBox={`0 0 ${W} ${H}`} width={W} height={H} onPointerMove={(e) => setHoverX(placeAt(e)?.x ?? null)} onPointerLeave={() => setHoverX(null)} onClick={click}>
                {blocks && <StructureBlocks f={f} y={2} layout={blocks} />}
                <Grid f={f} km />
                <ProfileLayers f={f} p={profile} o={{
                  wires: view.wires, clearance: view.clearance, crossings: marks, lengths: mapStrip,
                  selected: selected?.kind === 'structure' ? selected.id : null,
                  onStation: adding ? undefined : pick,
                  onCrossing: adding ? undefined : (c) => { if (c.manual) setCrossing({ id: c.manual, x: c.x, z: c.z, ground: pointAt(profile, c.x).pt.ground }); },
                }} />
                {mapStrip
                  ? <MapStrip f={f} box={{ x: PAD, y: stripY, w: W - 2 * PAD, h: stripH - 2 }} p={profile} structures={structures} spans={spans} crossings={marks} px={1.5} onStation={pick} />
                  : <StraightStrip f={f} y={stripY + 26} p={profile} onStation={pick} />}
                {hoverOn && (
                  <g className="pp-hover" pointerEvents="none">
                    <line className="pp-cursor" x1={hx} x2={hx} y1={f.top} y2={f.bottom} />
                    <circle cx={hx} cy={sy(hover.pt.cond)} r={3} className="pp-hover-cond" />
                    <circle cx={hx} cy={sy(hover.pt.ground)} r={3} fill="#c9a26b" />
                    <foreignObject x={hx > W - 210 ? hx - 190 : hx + 10} y={f.top + 4} width={180} height={84}>
                      <div className="pp-tip">
                        <b>Ch {chainage(hover.pt.x, 1)}</b>
                        <span>Ground {hover.pt.ground.toFixed(1)} m</span>
                        <span>Conductor {hover.pt.cond.toFixed(1)} m</span>
                        <span className={hover.pt.clear < hover.span.target ? 'bad' : 'ok'}>
                          Clearance {hover.pt.clear.toFixed(1)} m (needs {hover.span.target} m)
                        </span>
                      </div>
                    </foreignObject>
                  </g>
                )}
              </svg>
            </div>
          </div>
          {tall && <div className="pp-legend muted">
            <span><i className="lg-ground" /> Ground</span>
            <span><i className="lg-cond" style={{ background: VOLTAGES[profile.spans[0]?.voltage]?.color }} /> Conductors</span>
            <span><i className="lg-gw" /> Earth wire / OPGW</span>
            {view.clearance && <span><i className="lg-clear" /> Clearance line: ground must stay below it</span>}
            <span>Vertical scale exaggerated</span>
            {tall && view.blocks && !blocks && <span>Structures are too close together for their data at this scale: zoom in to see it</span>}
          </div>}
        </>
      )}
      {settings && <LineSettings profile={profile} onClose={() => setSettings(false)} />}
      {crossing && <CrossingDialog profile={profile} structures={structures} at={crossing} onClose={() => setCrossing(null)} />}
    </div>
  );
}

/** What the drawing shows, and what to do with it. */
function ViewMenu({ tall, refresh, download }: { tall: boolean; refresh: () => void; download: () => void }) {
  const view = useProfileView();
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!at) return;
    const off = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) { if (e instanceof KeyboardEvent) e.stopPropagation(); setAt(null); }
    };
    window.addEventListener('pointerdown', off, true);
    window.addEventListener('keydown', off, true);
    return () => { window.removeEventListener('pointerdown', off, true); window.removeEventListener('keydown', off, true); };
  }, [at]);
  const open = (e: React.MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    setAt(at ? null : { top: Math.min(r.bottom + 3, window.innerHeight - 270), right: Math.max(8, Math.min(window.innerWidth - r.right, window.innerWidth - 230)) });
  };
  return (
    <span ref={ref}>
      <button className="btn" aria-expanded={!!at} onClick={open}>View ▾</button>
      {at && (
        <div className="pp-show panel" style={at}>
          {SHOW.map((s) => (
            <label key={s.id}>
              <input type="checkbox" checked={view[s.id]} onChange={(e) => setProfileView({ [s.id]: e.target.checked })} />
              {s.label}
            </label>
          ))}
          {!tall && <p className="muted small">Structure data and the map strip need a taller panel. Open the Plan and profile view tab to see them.</p>}
          <div className="pp-show-do">
            <button className="btn" onClick={() => { setAt(null); refresh(); }} title="Read the terrain along the line again">Refresh terrain</button>
            <button className="btn" onClick={() => { setAt(null); download(); }} title="Download the drawing as an SVG image">Download SVG</button>
          </div>
        </div>
      )}
    </span>
  );
}

/** The profile at any chainage, read between the samples so it moves smoothly. */
function pointAt(profile: Profile, x: number): { span: ProfileSpan; pt: ProfilePoint; t: number } {
  const span = profile.spans.find((s) => x <= s.x0 + s.length) ?? profile.spans[profile.spans.length - 1];
  const t = Math.max(0, Math.min(1, (x - span.x0) / (span.length || 1)));
  const n = span.pts.length - 1;
  const i = Math.min(n - 1, Math.floor(t * n));
  const f = t * n - i;
  const a = span.pts[i];
  const b = span.pts[i + 1];
  const mix = (p: number, q: number) => p + (q - p) * f;
  return { span, t, pt: { x: mix(a.x, b.x), ground: mix(a.ground, b.ground), cond: mix(a.cond, b.cond), clear: mix(a.clear, b.clear) } };
}
