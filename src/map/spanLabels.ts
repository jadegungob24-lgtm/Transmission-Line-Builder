import maplibregl, { Map as MLMap } from 'maplibre-gl';
import { gridLine } from '../core/crs';
import { DEF_BY_ID, getModel } from '../catalog/structures';
import { VoltageId, VOLTAGES } from '../catalog/voltages';
import { editDirty, useStore } from '../core/store';
import type { Structure } from '../core/types';
import { neighbours } from '../network/connectivity';

// While a structure is being moved (or its unsaved panel edit moved it), label every
// span connected to it at its midpoint with the live length and the change from the
// saved length, so moving tower 2 between towers 1 and 3 shows both spans changing.

/**
 * Shortest and longest span allowed between two structures (m), as checkLink enforces them,
 * and the usual minimum, which low structures (diving structures, poles) may go under.
 */
export function spanLimits(a: Structure, b: Structure, voltage: VoltageId): { min: number; usual: number; max: number } {
  const V = VOLTAGES[voltage];
  const defs = [DEF_BY_ID[a.defId], DEF_BY_ID[b.defId]];
  const apart = getModel(a.defId, a.voltage).radius + getModel(b.defId, b.voltage).radius;
  const usual = Math.max(V.minSpan, apart);
  const low = defs.some((d) => d.id === 'diving' || d.category === 'pole');
  return { min: low ? apart * 0.75 : usual, usual, max: V.maxSpan * Math.min(...defs.map((d) => d.spanFactor)) };
}

/** The structure being moved, or moved by an unsaved edit: its spans have live labels. */
export function movedNow(): string | null {
  const s = useStore.getState();
  return s.movingId ?? (s.edit && editDirty(s) ? s.edit.id : null);
}

export function attachSpanLabels(map: MLMap): () => void {
  let markers: maplibregl.Marker[] = [];
  let raf = 0;

  const draw = () => {
    raf = 0;
    const s = useStore.getState();
    const id = movedNow();
    const st = id ? s.structures[id] : null;
    const base = s.edit?.base;
    const want = st
      ? neighbours(st.id, s.spans).map((n) => ({ n, o: s.structures[n.other] })).filter((r) => r.o)
      : [];
    // reuse markers so they don't flicker while dragging
    while (markers.length > want.length) markers.pop()!.remove();
    want.forEach(({ n, o }, i) => {
      const len = gridLine(st!, o).length;
      const b0 = base?.[st!.id];
      const b1 = base?.[o.id];
      const delta = b0 && b1 ? len - gridLine({ ...b0, id: st!.id }, b1).length : 0;
      const { min, max } = spanLimits(st!, o, n.span.voltage);
      const bad = len > max || len < min;
      let m = markers[i];
      if (!m) {
        // MapLibre positions the outer element with its own classes; the label is a child
        const outer = document.createElement('div');
        outer.appendChild(document.createElement('div'));
        m = new maplibregl.Marker({ element: outer, anchor: 'center' }).setLngLat([o.lng, o.lat]).addTo(map);
        markers.push(m);
      }
      const el = m.getElement().firstElementChild as HTMLDivElement;
      el.className = `span-tag${bad ? ' bad' : ''}`;
      el.innerHTML = '';
      el.append(`${len.toFixed(1)} m`);
      if (Math.abs(delta) >= 0.05) {
        const d = document.createElement('i');
        d.className = delta > 0 ? 'up' : 'down';
        d.textContent = `${delta > 0 ? '+' : '−'}${Math.abs(delta).toFixed(1)}`;
        el.append(d);
      }
      el.title = bad ? `Outside the ${min.toFixed(0)}–${max.toFixed(0)} m span limits` : '';
      m.setLngLat([(st!.lng + o.lng) / 2, (st!.lat + o.lat) / 2]);
    });
  };

  const unsub = useStore.subscribe((s, p) => {
    if (s.structures !== p.structures || s.movingId !== p.movingId || s.edit !== p.edit || s.spans !== p.spans) {
      if (!raf) raf = requestAnimationFrame(draw);
    }
  });
  return () => {
    unsub();
    cancelAnimationFrame(raf);
    markers.forEach((m) => m.remove());
    markers = [];
  };
}
