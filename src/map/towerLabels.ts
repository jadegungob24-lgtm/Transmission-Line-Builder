import type { Map as MLMap } from 'maplibre-gl';
import { keyOf, splitKey } from '../core/explorer';
import { isLight, labelSize, nudge, Offset, Placed, placeLabels, Side, spanLabel, structureLabel, ToPlace } from '../core/labels';
import { useStore } from '../core/store';
import { fromLines, FromLine, needsLine, spanFacts, spanLength, structureFacts } from '../network/labelFacts';
import { putLabel, useLabels, useLabelsUi } from '../ui/labelsView';
import '../ui/labels.css';
import type { SceneLayer } from './sceneLayer';
import { movedNow } from './spanLabels';
import { attachSymbols } from './symbolLayer';

// The labels of structures, floating just above their tops (T-001, SS-002 or the name you gave
// it, and more when chosen in the Labels window), and of spans. Positions follow the 3D model
// every frame. Where labels would overlap, the one nearer the camera wins; a label on show keeps
// its place while it can. While labels are placed by hand they can be dragged.

const MAX_LABELS = 400;
/** Tilted more than this counts as 3D, as in views.ts. */
const FLAT = 5;
/** With the camera still, how often the places are looked at again: terrain still loads under the models (ms). */
const IDLE_MS = 250;

interface Text { from: unknown[]; lines: string[] }
const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((v, i) => v === b[i]);

export function attachTowerLabels(map: MLMap, layer: SceneLayer): () => void {
  const box = document.createElement('div');
  box.className = 'tower-labels';
  map.getContainer().appendChild(box);
  const pool = new Map<string, HTMLDivElement>();
  let before = new Map<string, Side | 'hand'>();
  const detachSymbols = attachSymbols(map);

  // ---------------------------------------------------------------- what they say
  const texts = new Map<string, Text>();
  /** Values along the lines, worked out a moment after a change so that dragging stays quick. */
  let line = new Map<string, FromLine>();
  let lineOf: unknown[] = [];
  let lineTimer = 0;
  const lineRefs = () => { const s = useStore.getState(); return [s.structures, s.spans, s.crs]; };
  const readLines = () => {
    if (!needsLine(useLabels.getState().fields) || useStore.getState().movingId || same(lineOf, lineRefs())) return;
    window.clearTimeout(lineTimer);
    lineTimer = window.setTimeout(() => {
      const s = useStore.getState();
      lineOf = lineRefs();
      line = fromLines(s.structures, s.spans);
      redo();
    }, line.size ? 200 : 0);
  };
  const linesOf = (key: string, more: boolean): string[] => {
    const s = useStore.getState();
    const { fields, spanFields } = useLabels.getState();
    const [kind, id] = splitKey(key);
    const st = s.structures[id];
    const sp = s.spans[id];
    const from = kind === 's' ? [st, fields, line.get(id), s.crs, more] : [sp, spanFields, s.structures[sp.a], s.structures[sp.b], s.crs, s.design];
    let t = texts.get(key);
    if (!t || !same(t.from, from)) {
      const shown = kind === 's' && !more ? fields.slice(0, 1) : fields;
      texts.set(key, (t = { from, lines: kind === 's' ? structureLabel(structureFacts(st, s.crs, shown, line.get(id)), shown) : spanLabel(spanFacts(sp, spanLength(sp, s.structures)), spanFields) }));
    }
    return t.lines;
  };

  // ---------------------------------------------------------------- drawing
  let drag: { key: string; at: Offset } | null = null;
  const take = (key: string): HTMLDivElement => {
    let el = pool.get(key);
    if (!el) {
      el = document.createElement('div');
      el.className = 'tower-label';
      el.dataset.key = key;
      el.append(document.createElement('span'));
      box.appendChild(el);
      pool.set(key, el);
    }
    return el;
  };
  /** Take away what is not in `shown`: hidden while it may come back, removed when its object is gone. */
  const rest = (shown: Map<string, unknown>) => {
    const { structures, spans } = useStore.getState();
    for (const [key, el] of pool) {
      if (shown.has(key)) continue;
      const [kind, id] = splitKey(key);
      if ((kind === 's' ? structures : spans)[id]) el.style.display = 'none';
      else { el.remove(); pool.delete(key); texts.delete(key); }
    }
  };

  const update = () => {
    const s = useStore.getState();
    const o = useLabels.getState();
    const placing = useLabelsUi.getState().placing;
    const zoom = map.getZoom();
    const tilted = map.getPitch() > FLAT;
    const names = s.env.towerNames && o.fields.length > 0 && zoom >= o.from && !(tilted && o.in3d === 'none');
    const spansOn = o.spansOnMap && o.spanFields.length > 0 && zoom >= o.spansFrom && !(tilted && o.in3d !== 'same');
    const more = zoom >= o.moreFrom && !(tilted && o.in3d === 'name');
    const { hidden, labels: moved } = s.explorer;
    const spot = new Map<string, { x: number; y: number }>();
    const list: ToPlace[] = [];
    const sel = s.selected && labelKeyOf(s.selected);
    const multi = new Set(s.multi.length > 1 ? s.multi.map((id) => keyOf('s', id)) : s.picks);
    const add = (key: string, p: { x: number; y: number }) => {
      const lines = linesOf(key, more);
      if (!lines.length) return;
      const at = drag?.key === key ? drag.at : moved?.[key]?.map;
      spot.set(key, p);
      list.push({ id: key, x: p.x, y: p.y, ...labelSize(lines, o.size, o.back === 'box'), moved: at, must: key === sel || key === keyOf('s', s.movingId ?? ''), first: multi.has(key), after: key[0] === 'c' });
    };
    // nearer the camera = lower on screen in a tilted view: those win overlaps
    if (names) for (const t of layer.structureTops().sort((a, b) => b.y - a.y)) if (s.structures[t.id] && !hidden[keyOf('s', t.id)]) add(keyOf('s', t.id), t);
    if (spansOn) {
      const live = movedNow();
      for (const t of layer.spanMiddles().sort((a, b) => b.y - a.y)) {
        const sp = s.spans[t.id];
        // the spans of a structure on the move have their own live labels
        if (sp && s.structures[sp.a] && s.structures[sp.b] && !hidden[keyOf('c', t.id)] && sp.a !== live && sp.b !== live) add(keyOf('c', t.id), t);
      }
    }
    const placed = placeLabels(list, { side: o.side, gap: o.gap, avoid: o.avoid, max: MAX_LABELS, before });
    before = new Map(placed.map((p) => [p.id, p.side]));
    for (const p of placed) draw(p, spot.get(p.id)!, linesOf(p.id, more), p.id === sel || multi.has(p.id) || p.id === keyOf('s', s.movingId ?? ''), o.gap, placing, (drag?.key === p.id ? drag.at : moved?.[p.id]?.map) ?? null);
    rest(before);
  };
  const draw = (p: Placed, at: { x: number; y: number }, lines: string[], on: boolean, gap: number, placing: boolean, off: Offset | null) => {
    const el = take(p.id);
    const text = el.querySelector('span')!;
    const all = lines.join('\n');
    if (text.textContent !== all) text.textContent = all;
    el.classList.toggle('on', on);
    el.classList.toggle('span', p.id[0] === 'c');
    el.classList.toggle('many', lines.length > 1);
    if (placing !== (el.tabIndex === 0)) {
      el.tabIndex = placing ? 0 : -1;
      if (placing) { el.setAttribute('role', 'button'); el.setAttribute('aria-label', `Label ${lines[0]}: drag it, or use the arrow keys. Delete places it automatically.`); }
      else { el.blur(); el.removeAttribute('role'); el.removeAttribute('aria-label'); }
    }
    const [x, y, anchor] = off ? [at.x + off[0], at.y + off[1], 'translate(-50%, -50%)']
      : p.side === 'above' ? [at.x, at.y, `translate(-50%, calc(-100% - ${gap}px))`]
        : p.side === 'below' ? [at.x, at.y + gap, 'translate(-50%, 0)']
          : p.side === 'right' ? [at.x + gap, at.y, 'translate(0, -50%)'] : [at.x - gap, at.y, 'translate(-100%, -50%)'];
    el.style.display = '';
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) ${anchor}`;
    tie(el, off, p.box);
  };
  /** A thin line back to the structure when a label was put well away from it. */
  const tie = (el: HTMLDivElement, off: Offset | null, b: { l: number; r: number; t: number; b: number }) => {
    let line = el.querySelector('i');
    const [w, h] = [b.r - b.l, b.b - b.t];
    // from the edge of the label, not its middle
    const k = off && Math.max(Math.abs(off[0]) / (w / 2), Math.abs(off[1]) / (h / 2));
    const len = off && k! > 1 ? Math.hypot(off[0], off[1]) * (1 - 1 / k!) : 0;
    if (len < 12) return line?.remove();
    if (!line) el.prepend((line = document.createElement('i')));
    line.style.width = `${len.toFixed(1)}px`;
    line.style.transform = `translate(${(-off![0] / k!).toFixed(1)}px, ${(-off![1] / k!).toFixed(1)}px) rotate(${Math.atan2(-off![1], -off![0]).toFixed(4)}rad)`;
  };

  const style = () => {
    const o = useLabels.getState();
    box.style.setProperty('--lab-size', `${o.size}px`);
    box.style.setProperty('--lab-ink', o.color ?? '#fff');
    box.dataset.back = o.back;
    box.classList.toggle('dark-ink', !isLight(o.color));
    box.classList.toggle('placing', useLabelsUi.getState().placing);
  };

  // ---------------------------------------------------------------- when
  const eye = new Float64Array(16);
  let last = 0;
  let due = true;
  let idle = 0;
  const onRender = () => {
    const e = layer.viewProj.elements;
    const still = !due && e.every((v, i) => v === eye[i]);
    if (still && performance.now() - last < IDLE_MS) {
      if (!idle) idle = window.setTimeout(() => { idle = 0; onRender(); }, IDLE_MS);
      return;
    }
    eye.set(e);
    due = false;
    last = performance.now();
    update();
  };
  /** Place them again in the next frame, when the 3D models have caught up with the project. */
  const redo = () => { due = true; map.triggerRepaint(); };

  // ---------------------------------------------------------------- by hand
  const labelAt = (e: Event) => (useLabelsUi.getState().placing ? (e.target as Element).closest<HTMLElement>('.tower-label') : null);
  const offsetOf = (el: HTMLElement): Offset => {
    const key = el.dataset.key!;
    const [kind, id] = splitKey(key);
    const at = (kind === 's' ? layer.structureTops() : layer.spanMiddles()).find((t) => t.id === id);
    const r = el.querySelector('span')!.getBoundingClientRect();
    const c = map.getContainer().getBoundingClientRect();
    return at ? [r.left + r.width / 2 - c.left - at.x, r.top + r.height / 2 - c.top - at.y] : [0, 0];
  };
  const down = (e: PointerEvent) => {
    const el = labelAt(e);
    if (!el || e.button !== 0) return;
    e.stopPropagation();
    const key = el.dataset.key!;
    const from = offsetOf(el);
    const [x, y] = [e.clientX, e.clientY];
    el.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      if (!drag && Math.hypot(m.clientX - x, m.clientY - y) < 3) return;
      drag = { key, at: [from[0] + m.clientX - x, from[1] + m.clientY - y] };
      update();
    };
    const end = (m: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      const to = drag?.at;
      drag = null;
      if (to && m.type === 'pointerup') putLabel(key, 'map', to);
      update();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };
  const auto = (e: Event) => {
    const el = labelAt(e);
    if (!el) return;
    e.stopPropagation();
    e.preventDefault();
    putLabel(el.dataset.key!, 'map', null);
  };
  const key = (e: KeyboardEvent) => {
    const el = labelAt(e);
    if (!el || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') { e.stopPropagation(); useLabelsUi.setState({ placing: false }); return; }
    const to = nudge(e.key, e.shiftKey, offsetOf(el));
    if (to === undefined) return;
    e.preventDefault();
    e.stopPropagation(); // the map moves with these keys
    putLabel(el.dataset.key!, 'map', to);
  };
  const quiet = (e: Event) => { if (labelAt(e)) e.stopPropagation(); };
  box.addEventListener('pointerdown', down);
  box.addEventListener('mousedown', quiet);
  box.addEventListener('click', quiet);
  box.addEventListener('dblclick', auto);
  box.addEventListener('contextmenu', auto);
  box.addEventListener('keydown', key);

  style();
  readLines();
  map.on('render', onRender);
  const unsubs = [
    useStore.subscribe((s, p) => {
      if (s.structures !== p.structures || s.spans !== p.spans || s.explorer !== p.explorer || s.crs !== p.crs || s.movingId !== p.movingId) readLines();
      else if (s.env.towerNames === p.env.towerNames && s.selected === p.selected && s.multi === p.multi && s.picks === p.picks && s.edit === p.edit) return;
      redo();
    }),
    useLabels.subscribe(() => { style(); readLines(); redo(); }),
    useLabelsUi.subscribe((s, p) => { if (s.placing !== p.placing) { style(); redo(); } }),
  ];
  return () => {
    map.off('render', onRender);
    unsubs.forEach((off) => off());
    window.clearTimeout(lineTimer);
    window.clearTimeout(idle);
    detachSymbols();
    box.remove();
  };
}

const labelKeyOf = (q: { kind: 'structure' | 'span'; id: string }) => keyOf(q.kind === 'span' ? 'c' : 's', q.id);
