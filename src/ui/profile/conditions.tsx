import { useId } from 'react';
import { coldKnown, Condition, CONDITION_LABEL, hotKnown, LineDesign } from '../../core/lineDesign';
import type { Span } from '../../core/types';
import type { Profile, ProfilePoint } from '../../network/profile';
import { Frame, sxOf, syOf, textW } from './draw';

// The lowest conductor at several conditions on one profile, and which of them decides the ground
// clearance of each span. Only conditions with a value entered take part: a sag that stands in for a
// missing one is never drawn here as if it were that condition. Wind is left out: it swings the wires
// sideways, so they do not hang in this upright plane.

type Spans = Record<string, Span>;
const ORDER: Condition[] = ['hot', 'everyday', 'cold'];

/** Whether a usable value for this condition was entered for a span or for its voltage. */
export function entered(sp: Span, at: Condition, d: LineDesign): boolean {
  if (at === 'hot') return hotKnown(sp, 'cond', d);
  if (at === 'cold') return coldKnown(sp, 'cond', d);
  return (sp.C ?? d.wires[sp.voltage]?.C) != null;
}

/** On how many spans of a line each condition has a value, and what to say where that is not all of them. */
export function conditionState(p: Profile, spans: Spans, d: LineDesign, at: Condition): { n: number; note: string } {
  const own = p.spans.flatMap((s) => spans[s.id] ?? []);
  const n = own.filter((s) => entered(s, at, d)).length;
  if (n === own.length) return { n, note: '' };
  if (n) return { n, note: `value on ${n} of ${own.length} spans` };
  const typed = at !== 'everyday' && own.some((s) => (at === 'hot' ? s.hotC ?? d.wires[s.voltage]?.hotC : s.coldC ?? d.wires[s.voltage]?.coldC) != null);
  return { n, note: typed ? 'value entered can not be used' : 'no value entered' };
}

export interface Governs { span: string; at: Condition; pt: ProfilePoint; /** A hot value was entered, so nothing worse is missing. */ hot: boolean }
/** For each span the entered condition with the least clearance to spare. A span without any is left out. */
export function governing(by: Partial<Record<Condition, Profile | null>>, spans: Spans, d: LineDesign): Governs[] {
  const out = new Map<string, Governs>();
  for (const at of ORDER) {
    for (const s of by[at]?.spans ?? []) {
      const sp = spans[s.id];
      const pt = s.minClear;
      if (!sp || !pt || !entered(sp, at, d)) continue;
      const had = out.get(s.id);
      if (!had || pt.clear - pt.need < had.pt.clear - had.pt.need - 1e-9) out.set(s.id, { span: s.id, at, pt, hot: entered(sp, 'hot', d) });
    }
  }
  return [...out.values()];
}

const LOOK: Record<Condition, { ink: string; dash: [number, number, ...number[]] }> = {
  hot: { ink: '#e0662f', dash: [0.9, 0.35] },
  everyday: { ink: '#8b7bd8', dash: [0.2, 0.3] },
  cold: { ink: '#2f8fd6', dash: [0.9, 0.3, 0.2, 0.3] },
};
const dashOf = (at: Condition, u: number) => LOOK[at].dash.map((v) => (v * u).toFixed(1)).join(' ');

/** `by` = the line at every condition, `show` = the ones to draw, `drawn` = the one the profile itself is drawn at. */
export function ConditionLines({ f, by, show, drawn, spans, design }: {
  f: Frame; by: Partial<Record<Condition, Profile | null>>; show: Condition[]; drawn: Condition; spans: Spans; design: LineDesign;
}) {
  const clip = useId();
  const sx = sxOf(f);
  const sy = syOf(f);
  const u = f.u;
  const near = (s: { x0: number; length: number }) => s.x0 < f.x1 && s.x0 + s.length > f.x0;
  const used = show.filter((c) => by[c]?.spans.some((s) => spans[s.id] && entered(spans[s.id], c, design)));
  if (!used.length) return null;
  const marks = governing(by, spans, design).filter((g) => g.pt.x >= f.x0 && g.pt.x <= f.x1);
  // without a hot value a worse one can be missing: said at the mark, in short where the span is narrow, and in the legend
  const lacks = marks.some((g) => !g.hot);
  const list = (short: boolean) => [
    ...used.map((c) => ({ c, text: short ? CONDITION_LABEL[c] : `${CONDITION_LABEL[c]}, lowest conductor` })), { c: null, text: short ? 'Decides' : 'Condition that decides the clearance' },
    ...(lacks ? [{ c: '*' as const, text: short ? 'No hot value' : 'No hot value entered: hot is not compared' }] : []),
  ];
  const wide = (l: { text: string }[]) => Math.max(...l.map((r) => textW(r.text, u))) * 1.06 + u * 4.2;
  // a low drawing has it in one row along the top
  const flat = list(false).length * u * 1.35 > (f.bottom - f.top) * 0.4;
  const rows = list(flat || wide(list(false)) > (f.right - f.left) * 0.35);
  const step = wide(rows);
  const w = flat ? step * rows.length : step;
  return (
    <g pointerEvents="none" fontSize={u}>
      <clipPath id={clip}><rect x={f.left} y={f.top} width={f.right - f.left} height={f.bottom - f.top} /></clipPath>
      <g clipPath={`url(#${clip})`} fill="none">
        {used.map((c) => by[c]!.spans.filter((s) => near(s) && spans[s.id] && entered(spans[s.id], c, design)).map((s) => (
          <polyline key={`${c}${s.id}`} stroke={LOOK[c].ink} strokeWidth={c === drawn ? 2.6 : 1.8} strokeDasharray={dashOf(c, u)} points={s.pts.map((q) => `${sx(q.x).toFixed(1)},${sy(q.cond).toFixed(1)}`).join(' ')} />
        )))}
      </g>
      {marks.map((g) => {
        const s = by[g.at]!.spans.find((q) => q.id === g.span)!;
        const [x, y] = [sx(g.pt.x), sy(g.pt.cond)];
        const word = CONDITION_LABEL[g.at];
        const text = (g.hot ? [word, word[0]] : [`${word}, no hot value`, `${word}*`, `${word[0]}*`]).find((t) => textW(t, u) * 1.2 < sx(s.x0 + s.length) - sx(s.x0));
        const tw = text ? textW(text, u) * 1.06 + u * 0.6 : 0;
        const tx = Math.max(f.left, Math.min(f.right - tw, x - tw / 2));
        return (
          <g key={g.span}>
            <path d={`M${x} ${y} l${u * 0.4} ${u * 0.7} h${-u * 0.8} Z`} fill={LOOK[g.at].ink} stroke="var(--bg)" strokeWidth={0.8} />
            {text && <><rect x={tx} y={y + u * 0.8} width={tw} height={u * 1.35} rx={2} fill="var(--bg)" stroke={LOOK[g.at].ink} /><text x={tx + u * 0.3} y={y + u * 1.85} fill="var(--text)">{text}</text></>}
          </g>
        );
      })}
      <g transform={`translate(${f.left + 4} ${f.top + 4})`}>
        <rect width={w} height={(flat ? 1 : rows.length) * u * 1.35 + u * 0.5} rx={3} fill="var(--bg)" fillOpacity={0.88} stroke="var(--line)" />
        {rows.map((r, i) => {
          const y = u * (1.3 + (flat ? 0 : i * 1.35));
          return (
            <g key={r.text} transform={flat ? `translate(${i * step} 0)` : undefined}>
              {r.c === '*' ? <text x={u * 1.6} y={y} fill="var(--text)">*</text> : r.c ? <line x1={u * 0.5} x2={u * 3.3} y1={y - u * 0.35} y2={y - u * 0.35} stroke={LOOK[r.c].ink} strokeWidth={r.c === drawn ? 2.6 : 1.8} strokeDasharray={dashOf(r.c, u)} />
                : <path d={`M${u * 1.9} ${y - u * 0.7} l${u * 0.4} ${u * 0.7} h${-u * 0.8} Z`} fill="var(--muted)" />}
              <text x={u * 3.8} y={y} fill="var(--text)">{r.text}</text>
            </g>
          );
        })}
      </g>
    </g>
  );
}

/** The part of the View menu that chooses them. */
export function ConditionChoice({ value, onChange, note }: { value: Condition[]; onChange: (v: Condition[]) => void; note: (at: Condition) => { n: number; note: string } }) {
  return (
    <fieldset className="pp-conds">
      <legend>Show conditions</legend>
      {ORDER.map((c) => {
        const s = note(c);
        return (
          <label key={c}>
            <input type="checkbox" disabled={!s.n} checked={!!s.n && value.includes(c)} onChange={(e) => onChange(ORDER.filter((q) => (q === c ? e.target.checked : value.includes(q))))} />
            {CONDITION_LABEL[c]}{s.note && <span className="muted small">{s.note}</span>}
          </label>
        );
      })}
      <p className="muted small">With wind the wires swing sideways, so that condition is not drawn here.</p>
    </fieldset>
  );
}
