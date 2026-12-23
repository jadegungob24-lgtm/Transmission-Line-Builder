import { useEffect, useMemo, useRef, useState } from 'react';
import { VOLTAGES } from '../catalog/voltages';
import { useStore } from '../core/store';
import { loadTerrain, pointsBetween, sampleTerrain } from '../core/terrain';
import type { Selection } from '../core/types';
import { setProbe } from '../map/profileProbe';
import { runtime } from '../map/runtime';
import { useLayout } from './layout';
import { chainage, computeProfile, lineRoute, Profile, ProfilePoint, ProfileSpan } from '../network/profile';

// Plan & profile panel: the ground profile along the whole line with every
// structure, the sagging lowest conductor (and earth wire) of each span, the
// clearance target, and below it a straightened plan strip with deflection angles
// and span lengths. Hover for chainage / elevations, with a live marker at the same
// place on the map; click to bring that place into view, or a structure to select it.

const PLAN_H = 40;
/** Everything in the drawing below the profile itself: chainages, plan strip, deflections. */
const BELOW = 22 + PLAN_H + 14;
const PAD = { l: 52, r: 26, t: 30, b: 6 };

export function ProfilePanel() {
  const sel = useStore((s) => s.profileOf);
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const selected = useStore((s) => s.selected);
  const box = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const cache = useRef(new Map<string, (number | null)[]>());
  const [width, setWidth] = useState(900);
  const [height, setHeight] = useState(180);
  const [terrainTick, setTerrainTick] = useState(0);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  /** Chainage under the cursor (m), or null. */
  const [hoverX, setHoverX] = useState<number | null>(null);

  // measure the panel's drawing width once it is on screen (it isn't until a profile is opened)
  const open = sel != null;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const inner = () => {
      const cs = getComputedStyle(el);
      return el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    };
    const fit = () => { setWidth(Math.max(400, inner())); setHeight(el.clientHeight); };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);

  const route = useMemo(() => (sel ? lineRoute(sel, structures, spans) : null), [sel, structures, spans]);
  const routeKey = route?.join(',') ?? '';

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
  }, [route, structures, spans, terrainTick]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const close = () => useStore.getState().set({ profileOf: null });
  const refresh = () => void readGround();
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

  // ---------------------------------------------------------------- scales
  const PROFILE_H = Math.max(90, height - 58 - BELOW);
  const W = width;
  const innerW = W - PAD.l - PAD.r;
  const sx = (x: number) => PAD.l + (x / (profile.length || 1)) * innerW;
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of profile.stations) { lo = Math.min(lo, s.ground); hi = Math.max(hi, s.top); }
  for (const s of profile.spans) for (const p of s.pts) { lo = Math.min(lo, p.ground); hi = Math.max(hi, p.cond); }
  const span = Math.max(20, hi - lo);
  lo -= span * 0.08;
  hi += span * 0.06;
  const sy = (z: number) => PAD.t + (1 - (z - lo) / (hi - lo)) * (PROFILE_H - PAD.t - PAD.b);
  const planY = PROFILE_H + 22 + PLAN_H / 2;
  const H = PROFILE_H + BELOW;

  const groundPts = profile.spans.flatMap((s) => s.pts.map((p) => `${sx(p.x).toFixed(1)},${sy(p.ground).toFixed(1)}`));
  const groundArea = `M${sx(0)},${PROFILE_H - PAD.b} L${groundPts.join(' L')} L${sx(profile.length)},${PROFILE_H - PAD.b} Z`;

  // elevation grid
  const step = niceStep((hi - lo) / 5);
  const ticks: number[] = [];
  for (let z = Math.ceil(lo / step) * step; z <= hi; z += step) ticks.push(z);
  const xStep = niceStep(profile.length / Math.max(2, Math.floor(innerW / 110)));
  const xTicks: number[] = [];
  for (let x = 0; x <= profile.length + 1e-6; x += xStep) xTicks.push(x);

  const crowded = innerW / profile.stations.length < 26;
  const first = profile.stations[0];
  const last = profile.stations[profile.stations.length - 1];
  const volts = [...new Set(profile.spans.map((s) => VOLTAGES[s.voltage].label))].join(' / ');
  const mc = profile.minClear;

  const chainageAt = (e: React.MouseEvent) => {
    // the drawing is scaled down and centred when the panel is short, so ask the SVG itself
    const m = svgRef.current?.getScreenCTM();
    if (!m) return null;
    const px = (e.clientX - m.e) / m.a;
    const x = ((px - PAD.l) / innerW) * profile.length;
    return x < 0 || x > profile.length ? null : x;
  };
  /** Bring the clicked place on the line into view (structures have their own click). */
  const goTo = (e: React.MouseEvent) => {
    const x = chainageAt(e);
    if (x == null || (e.target as Element).closest('.pp-st')) return;
    setHoverX(x);
    const { span: s, t } = pointAt(profile, x);
    const a = structures[s.from];
    const b = structures[s.to];
    runtime.nav?.interrupt();
    runtime.map?.easeTo({ center: [a.lng + (b.lng - a.lng) * t, a.lat + (b.lat - a.lat) * t], duration: 700 });
  };
  const hx = hover ? sx(hover.pt.x) : 0;
  const pick = (id: string) => {
    const st = useStore.getState().structures[id];
    if (!st) return;
    useStore.getState().set({ selected: { kind: 'structure', id }, multi: [] });
    runtime.nav?.interrupt();
    runtime.map?.easeTo({ center: [st.lng, st.lat], zoom: Math.max(runtime.map.getZoom(), 15.5), duration: 800 });
  };
  const download = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.querySelectorAll('.pp-hover').forEach((n) => n.remove());
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = SVG_STYLE;
    clone.insertBefore(style, clone.firstChild);
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('width', String(W)); bg.setAttribute('height', String(H)); bg.setAttribute('fill', '#ffffff');
    clone.insertBefore(bg, style.nextSibling);
    const blob = new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Plan and profile ${first.tag}-${last.tag}.svg`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  return (
    <div className="profile" ref={box}>
      <div className="dock-bar">
        <div className="pp-title">
          <b>{first.tag} → {last.tag}</b>
          <span className="muted">
            {volts} · {(profile.length / 1000).toFixed(2)} km · {profile.stations.length} structures · {profile.spans.length} spans
            {mc && (
              <> · min. clearance <span className={profile.below ? 'bad' : 'ok'}>{mc.pt.clear.toFixed(1)} m</span> at {chainage(mc.pt.x)}</>
            )}
            {profile.below > 0 && <span className="bad"> · {profile.below} span{profile.below > 1 ? 's' : ''} below target</span>}
            {loading ? <span> · reading terrain…</span> : failed && <span className="bad"> · some terrain could not be loaded</span>}
          </span>
        </div>
        <span className="tb-gap" />
          <button className="btn" onClick={refresh} title="Re-sample the terrain along the line">Refresh terrain</button>
          <button className="btn" onClick={download} title="Download the drawing as an SVG image">Download SVG</button>
          <button className="btn" onClick={close} title="Clear this profile">Clear</button>
      </div>
      <svg ref={svgRef} className="pp-svg" viewBox={`0 0 ${W} ${H}`} width={W} height={H} onPointerMove={(e) => setHoverX(chainageAt(e))} onPointerLeave={() => setHoverX(null)} onClick={goTo}>
        {/* ---- profile */}
        {ticks.map((z) => (
          <g key={z}>
            <line className="pp-grid" x1={PAD.l} x2={W - PAD.r} y1={sy(z)} y2={sy(z)} />
            <text className="pp-axis" x={PAD.l - 6} y={sy(z) + 3} textAnchor="end">{z.toFixed(0)}</text>
          </g>
        ))}
        <text className="pp-axis" x={4} y={10}>Elev. (m)</text>
        <path className="pp-ground-fill" d={groundArea} />
        <polyline className="pp-ground" points={groundPts.join(' ')} />
        {profile.spans.map((s, i) => (
          <g key={i}>
            <polyline className="pp-target" points={s.pts.map((p) => `${sx(p.x).toFixed(1)},${sy(p.ground + s.target).toFixed(1)}`).join(' ')} />
            {s.gw.length > 0 && <polyline className="pp-gw" points={s.gw.map((p) => `${sx(p.x).toFixed(1)},${sy(p.z).toFixed(1)}`).join(' ')} />}
            <polyline
              className="pp-cond" stroke={s.minClear.clear < s.target ? '#ff4d4d' : VOLTAGES[s.voltage].color}
              points={s.pts.map((p) => `${sx(p.x).toFixed(1)},${sy(p.cond).toFixed(1)}`).join(' ')}
            />
            {s.minClear.clear < s.target && <circle className="pp-bad" cx={sx(s.minClear.x)} cy={sy(s.minClear.cond)} r={3.5} />}
          </g>
        ))}
        {profile.stations.map((st, i) => {
          const on = selected?.kind === 'structure' && selected.id === st.id;
          return (
            <g key={st.id} className={`pp-st ${on ? 'on' : ''}`} onClick={() => pick(st.id)}>
              <line className={st.strain ? 'pp-tower strain' : 'pp-tower'} x1={sx(st.x)} x2={sx(st.x)} y1={sy(st.ground)} y2={sy(st.top)} />
              <rect className="pp-hit" x={sx(st.x) - 6} y={sy(st.top) - 4} width={12} height={sy(st.ground) - sy(st.top) + 8} />
              {(!crowded || i % 2 === 0 || on || i === profile.stations.length - 1) && (
                <text className="pp-tag" x={sx(st.x)} y={sy(st.top) - 5} transform={crowded ? `rotate(-60 ${sx(st.x)} ${sy(st.top) - 5})` : undefined} textAnchor={crowded ? 'start' : 'middle'}>
                  {st.tag}
                </text>
              )}
            </g>
          );
        })}
        <line className="pp-axisline" x1={PAD.l} x2={W - PAD.r} y1={PROFILE_H - PAD.b} y2={PROFILE_H - PAD.b} />
        {xTicks.map((x) => (
          <text key={x} className="pp-axis" x={sx(x)} y={PROFILE_H + 8} textAnchor="middle">{chainage(x)}</text>
        ))}

        {/* ---- plan (straightened alignment) */}
        <text className="pp-label" x={4} y={planY + 4}>PLAN</text>
        <line className="pp-row" x1={sx(0)} x2={sx(profile.length)} y1={planY} y2={planY} />
        {profile.spans.map((s, i) => {
          const w = sx(s.x0 + s.length) - sx(s.x0);
          return (
            <g key={i}>
              <line x1={sx(s.x0)} x2={sx(s.x0 + s.length)} y1={planY} y2={planY} stroke={VOLTAGES[s.voltage].color} strokeWidth={2.5} />
              {w > 34 && <text className="pp-axis" x={sx(s.x0 + s.length / 2)} y={planY - 6} textAnchor="middle">{s.length.toFixed(0)} m</text>}
            </g>
          );
        })}
        {profile.stations.map((st) => {
          const d = st.deflection;
          const turn = d != null && Math.abs(d) >= 0.5;
          return (
            <g key={st.id} className="pp-st" onClick={() => pick(st.id)}>
              {st.strain ? (
                <rect className="pp-plan-st strain" x={sx(st.x) - 4} y={planY - 4} width={8} height={8} />
              ) : (
                <circle className="pp-plan-st" cx={sx(st.x)} cy={planY} r={3} />
              )}
              {turn && (
                <text className={`pp-defl ${Math.abs(d!) > 30 ? 'bad' : ''}`} x={sx(st.x)} y={planY + 17} textAnchor="middle">
                  {Math.abs(d!).toFixed(1)}° {d! > 0 ? 'R' : 'L'}
                </text>
              )}
            </g>
          );
        })}

        {/* ---- hover read-out */}
        {hover && (
          <g className="pp-hover">
            <line className="pp-cursor" x1={hx} x2={hx} y1={PAD.t - 6} y2={planY + 4} />
            <circle cx={hx} cy={sy(hover.pt.cond)} r={3} className="pp-hover-cond" />
            <circle cx={hx} cy={sy(hover.pt.ground)} r={3} fill="#c9a26b" />
            <foreignObject x={Math.min(hx + 10, W - 190)} y={PAD.t} width={180} height={84}>
              <div className="pp-tip">
                <b>Ch {chainage(hover.pt.x, 1)}</b>
                <span>Ground {hover.pt.ground.toFixed(1)} m</span>
                <span>Conductor {hover.pt.cond.toFixed(1)} m</span>
                <span className={hover.pt.clear < hover.span.target ? 'bad' : 'ok'}>
                  Clearance {hover.pt.clear.toFixed(1)} m (target {hover.span.target} m)
                </span>
              </div>
            </foreignObject>
          </g>
        )}
      </svg>
      <div className="pp-legend muted">
        <span><i className="lg-ground" /> Ground</span>
        <span><i className="lg-cond" /> Lowest conductor</span>
        <span><i className="lg-gw" /> Earth wire / OPGW</span>
        <span><i className="lg-target" /> Clearance target</span>
        <span><i className="lg-sq" /> Strain / station · <i className="lg-dot" /> Suspension</span>
        <span title="The plan is drawn straight, with each deflection angle marked L or R">Vertical scale exaggerated</span>
      </div>
    </div>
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

function niceStep(raw: number) {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-6))));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}

/** Inline styles for the downloaded SVG (light, print-friendly). */
const SVG_STYLE = `
text { font-family: Segoe UI, Arial, sans-serif; }
.pp-label { font-size: 11px; font-weight: 700; fill: #333; letter-spacing: 1px; }
.pp-axis { font-size: 9.5px; fill: #555; }
.pp-grid { stroke: #ddd; stroke-width: 1; }
.pp-axisline, .pp-row { stroke: #999; stroke-width: 1; }
.pp-ground-fill { fill: #efe3cf; }
.pp-ground { fill: none; stroke: #8b6b3d; stroke-width: 1.5; }
.pp-target { fill: none; stroke: #d9534f; stroke-width: 1; stroke-dasharray: 4 3; opacity: 0.7; }
.pp-cond { fill: none; stroke-width: 1.8; }
.pp-gw { fill: none; stroke: #888; stroke-width: 1; }
.pp-tower { stroke: #333; stroke-width: 1.6; }
.pp-tower.strain { stroke-width: 3; }
.pp-hit { fill: transparent; }
.pp-tag { font-size: 9px; fill: #222; }
.pp-plan-st { fill: #fff; stroke: #333; stroke-width: 1.3; }
.pp-defl { font-size: 9px; fill: #333; }
.pp-defl.bad { fill: #d9534f; }
.pp-bad { fill: #d9534f; }
`;
