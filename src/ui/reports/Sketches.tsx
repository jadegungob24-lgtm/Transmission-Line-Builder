import type { PlanSketch, ProfileSketch } from '../../core/reports';

// The two small drawings of a crossing. Always dark on white, as on paper; lines differ by their
// pattern as well as by their colour.

const W = 640;
/** A step of 1, 2 or 5 that gives about `n` of them. */
function step(size: number, n: number): number {
  const raw = Math.max(size, 1e-6) / n;
  const ten = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((k) => k * ten).find((k) => k >= raw)!;
}
const path = (pts: [number, number][]) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');

export function ProfileDrawing({ p }: { p: ProfileSketch }) {
  const H = 236;
  const box = { l: 48, r: W - 12, t: 16, b: H - 34 };
  const { cross } = p;
  const all = [...p.ground.flatMap((g) => g.z ?? []), ...p.wires.flatMap((w) => w.pts.map((q) => q.z)), cross.ours, cross.theirs];
  const [lo, hi] = [Math.min(...all), Math.max(...all)];
  const by = step(hi - lo || 1, 4);
  const [z0, z1] = [Math.floor(lo / by) * by, Math.ceil(hi / by) * by || by];
  const X = (x: number) => box.l + (x / (p.length || 1)) * (box.r - box.l);
  const Y = (z: number) => box.b - ((z - z0) / (z1 - z0 || 1)) * (box.b - box.t);
  const levels = Array.from({ length: Math.round((z1 - z0) / by) + 1 }, (_, i) => z0 + i * by);
  const runs: [number, number][][] = [[]];
  for (const g of p.ground) { if (g.z == null) runs.push([]); else runs[runs.length - 1].push([X(g.x), Y(g.z)]); }
  const at = X(cross.x);
  const right = at < W * 0.6;
  return (
    <figure className="rep-fig">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Profile of the span ${p.from} to ${p.to} with the crossing at ${cross.x.toFixed(0)} m`}>
        {levels.map((z) => (
          <g key={z}><path d={`M${box.l} ${Y(z)}H${box.r}`} stroke="#d5d9df" strokeWidth={0.6} /><text x={box.l - 5} y={Y(z) + 3} textAnchor="end">{+z.toFixed(2)}</text></g>
        ))}
        {[box.l, box.r].map((x) => <path key={x} d={`M${x} ${box.t}V${box.b}`} stroke="#8a919c" strokeWidth={0.8} />)}
        {runs.filter((r) => r.length > 1).map((r, i) => <path key={i} d={path(r)} fill="none" stroke="#6b4a22" strokeWidth={1.8} />)}
        {p.wires.map((w, i) => <path key={i} d={path(w.pts.map((q) => [X(q.x), Y(q.z)]))} fill="none" stroke={w.gw ? '#1c6b3a' : '#1d4f91'} strokeWidth={0.9} strokeDasharray={w.gw ? '6 3' : undefined} />)}
        <path d={`M${at} ${Y(cross.ours)}V${Y(cross.theirs)}`} stroke="#b00020" strokeWidth={1} strokeDasharray="2 2" />
        <circle cx={at} cy={Y(cross.ours)} r={2.6} fill="#1d4f91" />
        <path d={`M${at - 4} ${Y(cross.theirs) - 4}l8 8m0 -8l-8 8`} stroke="#b00020" strokeWidth={1.6} />
        <text x={at + (right ? 8 : -8)} y={Math.max(10, Y(cross.theirs) - 6)} textAnchor={right ? 'start' : 'end'} fill="#b00020">{cross.label}</text>
        <text x={box.l} y={H - 18}>{p.from}</text>
        <text x={box.r} y={H - 18} textAnchor="end">{p.to}</text>
        <text x={(box.l + box.r) / 2} y={H - 18} textAnchor="middle">{p.length.toFixed(2)} m</text>
        <text x={box.l} y={H - 4} className="rep-dim">Levels in m above sea level. Heights are drawn larger than lengths.</text>
      </svg>
      <figcaption>
        Profile. Wires: {p.at}. Solid line: conductors. Dashed line: OPGW or shield wire. Thick brown line: ground. Cross: wire of the other line.
        {p.ground.some((g) => g.z == null) && ' The ground is not known along part of the span and is left out there.'}
      </figcaption>
    </figure>
  );
}

export function PlanDrawing({ p }: { p: PlanSketch }) {
  const H = 230;
  const pad = 34;
  const pts = [...p.ours.line, ...(p.theirs?.line ?? []), p.at];
  const [w, e, s, n] = [Math.min(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[0])), Math.min(...pts.map((q) => q[1])), Math.max(...pts.map((q) => q[1]))];
  const k = Math.min((W - 2 * pad - 60) / Math.max(e - w, 1), (H - 2 * pad) / Math.max(n - s, 1));
  const [cx, cy] = [(w + e) / 2, (s + n) / 2];
  const at = ([x, y]: [number, number]): [number, number] => [(W - 60) / 2 + (x - cx) * k, H / 2 - (y - cy) * k];
  const bar = step(110 / k, 1.5);
  const line = ({ from, to, line: l }: PlanSketch['ours'], colour: string, dash?: string) => {
    const [a, b] = l.map(at);
    const name = ([x, y]: [number, number], t: string) => <text x={Math.min(W - 70, Math.max(4, x))} y={y + (y > H / 2 ? 15 : -8)} textAnchor={x < 60 ? 'start' : 'middle'} fill={colour}>{t}</text>;
    return (
      <g>
        <path d={path([a, b])} stroke={colour} strokeWidth={1.6} strokeDasharray={dash} />
        {[a, b].map(([x, y], i) => <rect key={i} x={x - 3} y={y - 3} width={6} height={6} fill="#fff" stroke={colour} strokeWidth={1.2} />)}
        {name(a, from)}{name(b, to)}
      </g>
    );
  };
  const [x, y] = at(p.at);
  return (
    <figure className="rep-fig">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Plan of the span ${p.ours.from} to ${p.ours.to} with the crossing point`}>
        {p.theirs && line(p.theirs, '#b00020', '7 3')}
        {line(p.ours, '#1d4f91')}
        <circle cx={x} cy={y} r={5} fill="none" stroke="#111" strokeWidth={1.4} />
        <path d={`M${W - 30} 58V18M${W - 36} 28l6 -10l6 10`} fill="none" stroke="#111" strokeWidth={1.4} />
        <text x={W - 30} y={72} textAnchor="middle">N</text>
        <path d={`M${W - 14 - bar * k} ${H - 14}v5h${bar * k}v-5`} fill="none" stroke="#111" strokeWidth={1} />
        <text x={W - 14 - (bar * k) / 2} y={H - 18} textAnchor="middle">{bar} m</text>
      </svg>
      <figcaption>
        Plan, north is up. Solid line: our span. Circle: the crossing with the {p.label.replace(/^C/, 'c')}. {p.theirs ? 'Dashed line: span of the other line.' : 'The direction of the other line is not entered, so it is not drawn.'}
      </figcaption>
    </figure>
  );
}
