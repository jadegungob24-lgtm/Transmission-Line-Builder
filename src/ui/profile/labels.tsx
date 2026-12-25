import { useMemo, useState } from 'react';
import { DEF_BY_ID } from '../../catalog/structures';
import { hasElev, surveyedElev } from '../../core/terrain';
import { isLight, LabelSettings, nudge, Offset, readable, spanLabel, structureLabel } from '../../core/labels';
import { useStore } from '../../core/store';
import type { Structure } from '../../core/types';
import { SELECTED, SELECTED_EDGE } from '../../map/selected';
import { spanFacts, structureFacts } from '../../network/labelFacts';
import { windHalf } from '../../network/loadSpans';
import type { Profile, ProfileSpan, ProfileStation } from '../../network/profile';
import { structureIcon } from '../Icons';
import { ICONS } from '../iconData';
import { isDark, useLayout } from '../layout';
import { putLabel, useLabels, useLabelsUi } from '../labelsView';
import type { Palette } from './draw';

// The label settings as the plan and profile view on screen uses them. The printed sheets and
// the exports are drawn without them, so they always look the same.

export interface ProfileLabels {
  o: LabelSettings;
  /** Text size against the usual one. */
  k: number;
  /** The chosen text colour, where it can be read on the drawing; null = the standard one. */
  ink: string | null;
  /** The lines of a structure's label; none while they are switched off. */
  of: (st: ProfileStation) => string[];
  span: (s: ProfileSpan) => string[];
  moved: (key: string) => Offset | undefined;
  placing: boolean;
  icon: (id: string) => string;
}

const BASE = 12;
/** Room the labels above the highest structure need besides the usual one-line name, in text heights. */
export function labelHead(l: ProfileLabels, p: Profile): number {
  if (l.o.side === 'below') return 0;
  const n = Math.max(1, ...p.stations.map((s) => l.of(s).length));
  return Math.max(0, n * l.k * 1.15 - 1.15 + Math.max(0, l.o.gap - 6) / BASE);
}

export function useProfileLabels(p: Profile | null, structures: Record<string, Structure>): ProfileLabels {
  const o = useLabels();
  const placing = useLabelsUi((s) => s.placing);
  const labels = useStore((s) => s.explorer.labels);
  const crs = useStore((s) => s.crs);
  const theme = useLayout((s) => s.theme);
  return useMemo(() => {
    const paper = isDark(theme) ? '#1e2831' : '#ffffff' /* --bg */;
    const texts = new Map<ProfileStation, string[]>();
    const wind = new Map(p?.stations.map((s, i) => [s, windHalf(p.spans[i - 1]?.length ?? 0) + windHalf(p.spans[i]?.length ?? 0)]));
    return {
      o, k: o.size / BASE, placing,
      ink: o.color && readable(o.color, paper) ? o.color : null,
      of: (st) => {
        if (!o.inProfile || !structures[st.id]) return [];
        let t = texts.get(st);
        if (!t) {
          const q = structures[st.id];
          // station, angle and ground as they are drawn here, also for a structure on several lines
          const facts = structureFacts(q, crs, o.fields);
          texts.set(st, (t = structureLabel({ ...facts, station: st.x, angle: st.deflection, elev: hasElev(q) ? surveyedElev(q) ?? st.ground : null, wind: wind.get(st) ?? null }, o.fields)));
        }
        return t;
      },
      span: (s) => (o.spansInProfile ? spanLabel(spanFacts(s, s.length), o.spanFields, 2, '') : []),
      moved: (key) => labels?.[key]?.profile,
      icon: (id) => (structures[id] ? structureIcon(DEF_BY_ID[structures[id].defId].icon) : 'suspension'),
    };
  }, [o, placing, labels, crs, theme, structures, p]);
}

/**
 * Lines of text in the middle of `x`, the first with its foot at `y`, on a box or an outline when
 * chosen. A selected one stands on the selection colour.
 */
export function LabelText({ lines, x, y, u, w, on, fill, back, pal, halo, weight }: {
  lines: string[]; x: number; y: number; u: number; w: number; on?: boolean; fill?: string; back: LabelSettings['back']; pal: Palette;
  /** Over a picture: the outline and the box take the opposite of this text colour. */
  halo?: string | null; weight?: number;
}) {
  const h = lines.length * u * 1.15;
  const onPicture = halo !== undefined;
  const light = isLight(halo ?? null);
  const plate = on ? SELECTED : back === 'box' ? (onPicture ? (light ? '#0a1018' : '#fff') : pal.paper) : null;
  const outline = onPicture && !on && back === 'outline' ? { stroke: light ? '#000' : '#fff', strokeWidth: u * 0.22, strokeOpacity: 0.65, paintOrder: 'stroke' as const, strokeLinejoin: 'round' as const } : undefined;
  return (
    <g fontSize={u} textAnchor="middle" fill={on ? SELECTED_EDGE : fill} fontWeight={weight}>
      {plate && <rect x={x - w / 2 - u * 0.3} y={y - u * 0.95} width={w + u * 0.6} height={h + u * 0.15} rx={u * 0.15} fill={plate} fillOpacity={on || !onPicture ? 1 : 0.88} stroke={on ? SELECTED_EDGE : pal.axis} strokeWidth={u * 0.07} />}
      {lines.map((t, i) => <text key={i} x={x} y={y + i * u * 1.15} {...outline}>{t}</text>)}
    </g>
  );
}

/** A label that can be dragged while labels are placed by hand. `off` is where its middle is, from its structure or span. */
export function Movable({ id, off, w, h, x, y, placing, name, children }: {
  id: string; off: Offset; w: number; h: number; /** Its middle. */ x: number; y: number; placing: boolean; name: string; children: React.ReactNode;
}) {
  const [by, setBy] = useState<Offset | null>(null);
  if (!placing) return <g>{children}</g>;
  const down = (e: React.PointerEvent<SVGGElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const el = e.currentTarget;
    const [sx, sy] = [e.clientX, e.clientY];
    let now: Offset | null = null;
    el.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => { if (now || Math.hypot(m.clientX - sx, m.clientY - sy) >= 3) setBy((now = [m.clientX - sx, m.clientY - sy])); };
    const end = (m: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      setBy(null);
      if (now && m.type === 'pointerup') putLabel(id, 'profile', [off[0] + now[0], off[1] + now[1]]);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };
  const auto = (e: React.SyntheticEvent) => { e.stopPropagation(); e.preventDefault(); putLabel(id, 'profile', null); };
  return (
    <g
      className="pp-label placing" role="button" tabIndex={0} aria-label={`Label ${name}: drag it, or use the arrow keys. Delete places it automatically.`}
      transform={by ? `translate(${by[0]} ${by[1]})` : undefined} onPointerDown={down} onDoubleClick={auto} onContextMenu={auto} onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        const to = e.ctrlKey || e.metaKey || e.altKey ? undefined : nudge(e.key, e.shiftKey, off);
        if (to === undefined) return;
        e.preventDefault();
        e.stopPropagation();
        putLabel(id, 'profile', to);
      }}
    >
      {children}
      <rect className="pp-grab" x={x - w / 2 - 3} y={y - h / 2 - 2} width={w + 6} height={h + 4} fill="transparent" />
    </g>
  );
}

/** The ring of a selected structure on the plan strips, as on the map. */
export const Ring = ({ x, y, r }: { x: number; y: number; r: number }) => (
  <g fill="none" pointerEvents="none">
    <circle cx={x} cy={y} r={r} stroke={SELECTED_EDGE} strokeWidth={r * 0.5} strokeOpacity={0.55} />
    <circle cx={x} cy={y} r={r * 1.1} stroke={SELECTED} strokeWidth={r * 0.25} />
  </g>
);
/** The glow under a selected span, as on the map. */
export const Glow = ({ points, w }: { points: string; w: number }) => (
  <g className="pp-picked" fill="none" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none">
    <polyline points={points} stroke={SELECTED_EDGE} strokeWidth={w * 1.5} opacity={0.55} />
    <polyline points={points} stroke={SELECTED} strokeWidth={w} opacity={0.85} />
  </g>
);
/** The icon of a structure type as a symbol on a plan strip. */
export const IconMark = ({ name, x, y, size, ink, halo }: { name: string; x: number; y: number; size: number; ink: string; halo?: string }) => {
  const art = { __html: ICONS[name as keyof typeof ICONS].replace(/ stroke-width="[^"]*"/g, '') };
  return (
    <g transform={`translate(${x - size / 2} ${y - size / 2}) scale(${size / 24})`} fill="none" strokeLinecap="round" strokeLinejoin="round">
      {halo && <g stroke={halo} strokeWidth={4.4} dangerouslySetInnerHTML={art} />}
      <g stroke={ink} strokeWidth={1.7} dangerouslySetInnerHTML={art} />
    </g>
  );
};
