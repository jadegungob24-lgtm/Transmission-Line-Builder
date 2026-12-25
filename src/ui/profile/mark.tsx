import type { Mark } from '../mark';
import { Frame, sxOf, syOf, textW } from './draw';

// The place of a check on the profile, on screen only: the class pp-hover keeps it out of the download.

/** `x` = its station, from markStation. */
export function MarkLine({ f, x, mark }: { f: Frame; x: number; mark: Mark }) {
  const u = f.u;
  const ink = mark.bad ? 'var(--bad)' : 'var(--accent)';
  const at = sxOf(f)(x);
  const sy = syOf(f);
  const [y0, y1] = mark.z ? mark.z.map(sy).sort((a, b) => a - b) : [0, 0];
  const gap = mark.z && `${Math.abs(mark.z[0] - mark.z[1]).toFixed(2)} m`;
  const room = f.right - f.left - u * 2;
  let label = mark.label;
  while (label.length > 4 && textW(label, u) * 1.06 > room) label = `${label.slice(0, -2).trimEnd()}…`;
  const w = textW(label, u) * 1.06 + u;
  /** Beside the line, on the side with room, and always inside the drawing. */
  const left = (width: number) => Math.max(f.left, Math.min(f.right - width, at + u * 0.7 + width > f.right ? at - u * 0.7 - width : at + u * 0.7));
  const gw = gap ? textW(gap, u) * 1.06 + u : 0;
  const ly = f.top + u * 0.4;
  // the size sits in the middle of its arrow, but never on the label
  const gy = Math.max(ly + u * 2.2, Math.min(f.bottom - u * 1.6, (y0 + y1) / 2 - u * 0.75));
  const tip = Math.min(u * 0.7, (y1 - y0) / 3);
  return (
    <g className="pp-hover pp-mark" pointerEvents="none" fontSize={u}>
      <line x1={at} x2={at} y1={f.top} y2={f.bottom} stroke={ink} strokeWidth={1.2} strokeDasharray="7 3" />
      {gap && (
        <g stroke={ink} strokeWidth={2} fill={ink}>
          <line x1={at} x2={at} y1={y0} y2={y1} />
          {[y0, y1].map((y, i) => <line key={i} x1={at - u * 0.7} x2={at + u * 0.7} y1={y} y2={y} />)}
          {tip > 1 && [[y0, tip], [y1, -tip]].map(([y, d], i) => <path key={i} stroke="none" d={`M${at} ${y} l${tip * 0.5} ${d} h${-tip} Z`} />)}
        </g>
      )}
      {([[label, left(w), ly, w], ...(gap ? [[gap, left(gw), gy, gw]] : [])] as [string, number, number, number][]).map(([t, x0, y, width], i) => (
        <g key={i}>
          <rect x={x0} y={y} width={width} height={u * 1.5} rx={2} fill="var(--bg)" stroke={ink} />
          <text x={x0 + u / 2} y={y + u * 1.1} fill="var(--text)" fontWeight={600}>{t}</text>
        </g>
      ))}
    </g>
  );
}
