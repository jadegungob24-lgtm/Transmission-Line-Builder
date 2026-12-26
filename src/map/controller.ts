import type { Map as MLMap, MapMouseEvent } from 'maplibre-gl';
import { DEF_BY_ID, getModel, StructureDef } from '../catalog/structures';
import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { keyOf } from '../core/explorer';
import { bearingDeg, distanceM, enuOffset, inPhilippines, LL, offsetLL } from '../core/geo';
import { loadTerrain, sampleTerrain } from '../core/terrain';
import { checkLink, structureTag, useHud, selectedKeys, useStore } from '../core/store';
import type { Span, Structure } from '../core/types';
import { areasAt } from '../network/areas';
import { neighbours } from '../network/connectivity';
import { pointRowProblem } from '../network/rowOverlap';
import { crossingAt } from './crossingMarkers';
import { runtime } from './runtime';
import { GhostState, SceneLayer } from './sceneLayer';

// Turns mouse and keyboard input into construction actions, and keeps the
// placement ghost (structure + preview conductors) in sync with the cursor.

const ROUTE_END: Record<string, string> = {
  'dc-suspension': 'dc-deadend',
  'sc-suspension': 'sc-deadend',
  'pole-sc': 'pole-sc',
  'pole-dc': 'pole-dc',
  'pole-dist': 'pole-dist',
};

const GHOST = '__ghost';

export class Controller {
  private mouse: { x: number; y: number; lng: number; lat: number } | null = null;
  private rightDown: { x: number; y: number } | null = null;
  private lastGhostRot = 0;
  private elevTimer: number;
  private unsub: () => void;
  private removeDom: () => void;

  constructor(private map: MLMap, private layer: SceneLayer) {
    map.on('mousemove', this.onMove);
    map.on('click', this.onClick);
    const el = map.getCanvasContainer();
    // Camera drags (middle / right / modifier drags) live in navigation.ts.
    // Here a right-click without dragging cancels the current action.
    const down = (e: MouseEvent) => {
      if (e.button === 2) this.rightDown = { x: e.clientX, y: e.clientY };
    };
    const move = () => {};
    const up = (e: MouseEvent) => {
      if (e.button === 2 && this.rightDown) {
        if (Math.hypot(e.clientX - this.rightDown.x, e.clientY - this.rightDown.y) < 5) this.rightClick(e);
        this.rightDown = null;
      }
    };
    const ctx = (e: Event) => e.preventDefault();
    const leave = () => {
      this.mouse = null;
      this.layer.setGhost(null);
      this.layer.setHighlight(null);
    };
    el.addEventListener('mousedown', down, true);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    el.addEventListener('contextmenu', ctx);
    el.addEventListener('mouseleave', leave);
    this.removeDom = () => {
      el.removeEventListener('mousedown', down, true);
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      el.removeEventListener('contextmenu', ctx);
      el.removeEventListener('mouseleave', leave);
    };

    this.unsub = useStore.subscribe((s, p) => {
      if (s.tool !== p.tool || s.buildDefId !== p.buildDefId || s.voltage !== p.voltage || s.chainFrom !== p.chainFrom ||
          s.ghostRot !== p.ghostRot || s.autoConnect !== p.autoConnect) this.refresh();
    });

    // terrain tiles stream in progressively, so keep the 3D models sitting on the drawn terrain
    this.elevTimer = window.setInterval(() => this.layer.drape(), 1500);
  }

  dispose() {
    this.map.off('mousemove', this.onMove);
    this.map.off('click', this.onClick);
    this.removeDom();
    this.unsub();
    window.clearInterval(this.elevTimer);
  }

  /** What was hit, unless it has just been removed and the scene has not caught up yet. */
  private live(hit: ReturnType<SceneLayer['pick']>) {
    if (!hit) return null;
    const s = useStore.getState();
    return (hit.kind === 'structure' ? s.structures : s.spans)[hit.id] ? hit : null;
  }

  /**
   * Ground elevation in true metres: from the terrain tile if it is loaded, otherwise
   * from the terrain on screen until core/elevations.ts has read the tile. 0 = unknown.
   */
  private elev(p: LL): number {
    return sampleTerrain(p) ?? (this.map.queryTerrainElevation(p) ?? 0) / (useStore.getState().env.exaggeration || 1);
  }

  // ------------------------------------------------------------------ helpers

  private msg(msg: string, ok = true) {
    const h = useHud.getState();
    if (h.msg !== msg || h.ok !== ok) useHud.setState({ msg, ok });
  }

  private ghostStruct(def: StructureDef, p: LL, rotation: number, id = GHOST): Structure {
    const s = useStore.getState();
    const voltage = def.voltages === 'any' || def.voltages.includes(s.voltage) ? s.voltage : def.voltages[def.voltages.length - 1];
    return { id, defId: def.id, voltage, lng: p.lng, lat: p.lat, rotation, manualRot: false, elev: this.elev(p), builtAt: 0 };
  }

  /** Placement validity for a new or moved structure. */
  private siteProblem(st: Structure, ignore: Set<string> = new Set(), structures = useStore.getState().structures): string | null {
    if (!inPhilippines(st.lng, st.lat)) return 'Outside Philippine territory';
    if (st.elev < 0.5) return 'Cannot build on water';
    const r = getModel(st.defId, st.voltage).radius;
    for (const o of Object.values(structures)) {
      if (o.id === st.id || ignore.has(o.id)) continue;
      const lim = (r + getModel(o.defId, o.voltage).radius) * 0.75;
      if (Math.abs(o.lat - st.lat) > 0.01) continue;
      if (distanceM(o, st) < lim) return `Too close to ${DEF_BY_ID[o.defId].short}`;
    }
    const no = areasAt(st, useStore.getState().design.areas)[0];
    return no?.kind === 'no' ? `No structures in "${no.name}"${no.reason ? `: ${no.reason}` : ''}` : null;
  }

  /** What to add to the hint where a structure costs more: it may still stand there. */
  private costNote(at: LL[]): string {
    const { areas } = useStore.getState().design;
    const on = areas?.length ? at.map((p) => areasAt(p, areas).filter((a) => a.kind === 'cost')).filter((l) => l.length) : [];
    if (!on.length) return '';
    const names = [...new Set(on.flat())].map((a) => `"${a.name}"${a.reason ? ` (${a.reason})` : ''}`).join(', ');
    return at.length === 1 ? ` · extra cost in ${names}` : ` · ${on.length} at extra cost in ${names}`;
  }

  /**
   * Right-of-way check for a structure at `st`: its centre must not stand inside the
   * ROW of another transmission line. Overlapping or crossing ROW corridors are fine;
   * only the tower centre counts. Spans of the structures it connects to (`links`)
   * don't count, since that is the line it belongs to.
   */
  private rowProblem(st: LL & { id?: string }, links: { other: Structure; voltage: VoltageId }[], extraSkip: string[] = [], structures = useStore.getState().structures): string | null {
    const { spans, env, design } = useStore.getState();
    const skip = new Set<string>([...(st.id ? [st.id] : []), ...links.map((l) => l.other.id), ...extraSkip]);
    return pointRowProblem(st, skip, spans, structures, design.rowGap ?? env.rowMinCenterM);
  }

  /** Validity of an existing structure at a new position (site + its spans' lengths and ROW). */
  private moveProblem(moved: Structure, structures = useStore.getState().structures): string | null {
    const prob = this.siteProblem(moved, undefined, structures);
    if (prob) return prob;
    const { spans } = useStore.getState();
    const links: { other: Structure; voltage: VoltageId }[] = [];
    for (const nb of neighbours(moved.id, spans)) {
      const other = structures[nb.other];
      if (!other) continue;
      const V = VOLTAGES[nb.span.voltage];
      const max = V.maxSpan * Math.min(DEF_BY_ID[moved.defId].spanFactor, DEF_BY_ID[other.defId].spanFactor);
      const d = distanceM(moved, other);
      if (d > max) return `Span too long: ${d.toFixed(0)} m (max ${max.toFixed(0)} m)`;
      links.push({ other, voltage: nb.span.voltage });
    }
    return this.rowProblem(moved, links, [], structures);
  }

  /**
   * Check new positions for several structures together, each against where the others end up.
   * Nothing is changed and the camera stays: the ground is read from the terrain tiles.
   */
  async checkMoves(to: Record<string, LL>): Promise<{ patches: Record<string, Partial<Structure>>; problems: Record<string, string> }> {
    const problems: Record<string, string> = {};
    for (const [id, p] of Object.entries(to)) if (!inPhilippines(p.lng, p.lat)) problems[id] = 'Outside Philippine territory';
    const ids = Object.keys(to).filter((id) => !problems[id]);
    await loadTerrain(ids.map((id) => to[id]));
    const patches: Record<string, Partial<Structure>> = {};
    const next = { ...useStore.getState().structures };
    for (const id of ids) {
      if (!next[id]) { problems[id] = 'Structure no longer exists'; continue; }
      const elev = sampleTerrain(to[id]);
      if (elev == null) { problems[id] = 'The ground elevation there could not be read. Check the internet connection'; continue; }
      patches[id] = { lng: to[id].lng, lat: to[id].lat, elev };
      next[id] = { ...next[id], ...patches[id] };
    }
    // taking one back can bring it too close to another that moved: look again until nothing changes
    for (let again = true; again;) {
      again = false;
      for (const id of Object.keys(patches)) {
        const why = this.moveProblem(next[id], next);
        if (!why) continue;
        problems[id] = why;
        delete patches[id];
        next[id] = useStore.getState().structures[id];
        again = true;
      }
    }
    return { patches, problems };
  }

  /**
   * Move a structure to typed-in coordinates. If the spot is off screen the camera
   * goes there first, so the terrain under it is loaded before the elevation is read.
   * Resolves to an error message, or null once the structure has moved.
   */
  async relocate(id: string, p: LL): Promise<string | null> {
    if (!inPhilippines(p.lng, p.lat)) return 'Outside Philippine territory';
    const map = this.map;
    const back = { center: map.getCenter(), zoom: map.getZoom() };
    let flew = false;
    if (!map.getBounds().contains([p.lng, p.lat]) || map.getZoom() < 13) {
      flew = true;
      runtime.nav?.interrupt();
      await new Promise<void>((done) => {
        map.once('moveend', () => (map.areTilesLoaded() ? done() : map.once('idle', () => done())));
        map.easeTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 15), duration: 900 });
      });
    }
    await loadTerrain([p]);
    const st = useStore.getState().structures[id];
    if (!st) return 'Structure no longer exists';
    const moved = { ...st, lng: p.lng, lat: p.lat, elev: this.elev(p) };
    const prob = this.moveProblem(moved);
    if (prob) {
      // rejected: take the camera back to where the structure still is
      if (flew) map.easeTo({ ...back, duration: 900 });
      return prob;
    }
    useStore.getState().patchStructure(id, { lng: p.lng, lat: p.lat, elev: moved.elev }, true);
    this.refresh();
    return null;
  }

  /**
   * The line section through a structure or span: the run of intermediate
   * (suspension) structures between two anchors (angle / dead-end towers,
   * stations, line ends). Returns the ordered ids, anchors at both ends.
   */
  sectionOf(sel: { kind: 'structure' | 'span'; id: string }): string[] | null {
    const { structures, spans } = useStore.getState();
    const through = (id: string) => {
      const st = structures[id];
      if (!st) return false;
      const def = DEF_BY_ID[st.defId];
      return def.role === 'line' && (def.maxAngle ?? 90) <= 15 && !getModel(st.defId, st.voltage).strain && neighbours(id, spans).length === 2;
    };
    let a: string;
    let b: string;
    if (sel.kind === 'span') {
      const sp = spans[sel.id];
      if (!sp) return null;
      [a, b] = [sp.a, sp.b];
    } else {
      if (!through(sel.id)) return null;
      const nb = neighbours(sel.id, spans);
      return [...this.walk(nb[0].other, sel.id, through).reverse(), sel.id, ...this.walk(nb[1].other, sel.id, through)];
    }
    return [...this.walk(a, b, through).reverse(), ...this.walk(b, a, through)];
  }

  /** Follow the line from `from` (coming from `prev`) through intermediate structures to the next anchor. */
  private walk(from: string, prev: string, through: (id: string) => boolean): string[] {
    const { spans } = useStore.getState();
    const out = [from];
    const seen = new Set([prev, from]);
    let cur = from;
    let back = prev;
    while (through(cur)) {
      const next = neighbours(cur, spans).map((n) => n.other).find((o) => o !== back);
      if (!next || seen.has(next)) break; // closed loop
      out.push(next);
      seen.add(next);
      back = cur;
      cur = next;
    }
    return out;
  }

  /**
   * Line up the intermediate structures of a section on the straight line
   * between its two anchors, evenly spaced. Resolves to an error message, or null.
   */
  async straighten(sel: { kind: 'structure' | 'span'; id: string }): Promise<string | null> {
    const chain = this.sectionOf(sel);
    if (!chain) return 'Select a suspension tower or a span inside a line section';
    if (chain.length < 3) return 'This section has no intermediate towers to align';
    const s0 = useStore.getState();
    const A = s0.structures[chain[0]];
    const B = s0.structures[chain[chain.length - 1]];
    const mids = chain.slice(1, -1);
    const [e, n] = enuOffset(A, B);
    const k = chain.length - 1;
    const targets = mids.map((_, i) => offsetLL(A, (e * (i + 1)) / k, (n * (i + 1)) / k));

    // make sure the terrain under the new spots is loaded before reading elevations
    const map = this.map;
    const b = map.getBounds();
    if (map.getZoom() < 12 || !targets.every((p) => b.contains([p.lng, p.lat]))) {
      runtime.nav?.interrupt();
      const lngs = [A.lng, B.lng];
      const lats = [A.lat, B.lat];
      await new Promise<void>((done) => {
        map.once('moveend', () => (map.areTilesLoaded() ? done() : map.once('idle', () => done())));
        map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: 60, maxZoom: 16, duration: 900 });
      });
    }

    await loadTerrain(targets);
    const s = useStore.getState();
    const ignore = new Set(chain);
    const patch: Record<string, Partial<Structure>> = {};
    const prev: Record<string, Partial<Structure>> = {};
    for (let i = 0; i < mids.length; i++) {
      const st = s.structures[mids[i]];
      if (!st) return 'The section changed; try again';
      const p = targets[i];
      const moved: Structure = { ...st, lng: p.lng, lat: p.lat, elev: this.elev(p), manualRot: false };
      const prob = this.siteProblem(moved, ignore);
      if (prob) return `${structureTag(st)}: ${prob}`;
      patch[st.id] = { lng: p.lng, lat: p.lat, elev: moved.elev, manualRot: false };
      prev[st.id] = { lng: st.lng, lat: st.lat, elev: st.elev, rotation: st.rotation, manualRot: st.manualRot };
    }
    s.patchStructures(patch);
    s.set({ alignUndo: { key: `${sel.kind}:${sel.id}`, prev } });
    this.refresh();
    return null;
  }

  undoStraighten() {
    const s = useStore.getState();
    if (!s.alignUndo) return;
    s.patchStructures(s.alignUndo.prev);
    s.set({ alignUndo: null });
    this.refresh();
  }

  private ghostSpan(A: Structure, B: Structure, extra?: Record<string, Span>) {
    const s = useStore.getState();
    const spans = extra ? { ...s.spans, ...extra } : s.spans;
    const chk = checkLink(A, B, spans, s.voltage);
    const span: Span = {
      id: `g${A.id}${B.id}`, a: A.id, b: B.id,
      voltage: chk.ok ? chk.voltage : DEF_BY_ID[A.defId].voltages !== 'any' ? A.voltage : B.voltage,
      slotsA: chk.ok ? chk.slotsA : getModel(A.defId, A.voltage).exclusive ? [0] : [],
      slotsB: chk.ok ? chk.slotsB : getModel(B.defId, B.voltage).exclusive ? [0] : [],
      builtAt: 0,
    };
    return { span, chk };
  }

  private routeDef(): StructureDef {
    const s = useStore.getState();
    return DEF_BY_ID[s.buildDefId && ROUTE_END[s.buildDefId] ? s.buildDefId : 'dc-suspension'];
  }

  private planRoute(start: Structure, endP: LL, endSt: Structure | null) {
    const s = useStore.getState();
    const def = this.routeDef();
    const endDef = DEF_BY_ID[ROUTE_END[def.id]];
    const V = VOLTAGES[this.ghostStruct(def, endP, 0).voltage];
    const end = endSt ?? this.ghostStruct(endDef, endP, 0, '__r_end');
    const [e, n] = enuOffset(start, end);
    const len = Math.hypot(e, n);
    const spacing = V.maxSpan * def.spanFactor * 0.82;
    const count = Math.max(1, Math.ceil(len / spacing));
    if (count > 150) return { problem: 'Route too long for one click: add a waypoint first', structs: [], valid: [], spans: [] as GhostState['spans'] };
    const brg = bearingDeg(start, end);
    const nodes: Structure[] = [start];
    for (let i = 1; i < count; i++) {
      const p = offsetLL(start, (e * i) / count, (n * i) / count);
      nodes.push(this.ghostStruct(def, p, brg, `__r${i}`));
    }
    if (!endSt) end.rotation = brg;
    nodes.push(end);
    const newOnes = nodes.filter((x) => !s.structures[x.id]);
    const ignore = new Set(nodes.map((x) => x.id));
    // the route's own ends may sit on / connect to existing structures: their spans don't count
    const ends = [start.id, ...(endSt ? [endSt.id] : [])];
    const why = (x: Structure) => this.siteProblem(x, ignore) ?? pointRowProblem(x, new Set(ends), s.spans, s.structures, s.design.rowGap ?? s.env.rowMinCenterM);
    const valid = newOnes.map((x) => !why(x));
    let problem: string | null = null;
    const bad = newOnes.findIndex((_, i) => !valid[i]);
    if (bad >= 0) problem = `Tower ${bad + 1}: ${why(newOnes[bad])}`;
    const spans: GhostState['spans'] = [];
    for (let i = 0; i < nodes.length - 1; i++) {
      const g = this.ghostSpan(nodes[i], nodes[i + 1]);
      spans.push({ A: nodes[i], B: nodes[i + 1], span: g.span, valid: g.chk.ok });
      if (!g.chk.ok && !problem) problem = g.chk.reason;
    }
    return { problem, structs: newOnes, valid, spans, nodes, len, count };
  }

  // ------------------------------------------------------------------ ghost / hover

  refresh() {
    if (this.mouse) this.update(this.mouse.x, this.mouse.y, { lng: this.mouse.lng, lat: this.mouse.lat });
    else this.layer.setGhost(null);
  }

  private onMove = (e: MapMouseEvent) => {
    this.mouse = { x: e.point.x, y: e.point.y, lng: e.lngLat.lng, lat: e.lngLat.lat };
    useHud.setState({ lng: e.lngLat.lng, lat: e.lngLat.lat, elev: this.elev(e.lngLat) });
    this.update(e.point.x, e.point.y, e.lngLat);
  };

  private update(px: number, py: number, p: LL) {
    const s = useStore.getState();
    const hit = this.live(this.layer.pick(px, py, s.tool === 'select' || s.tool === 'bulldoze' || s.tool === 'unstring', s.tool === 'unstring'));
    const hitSt = hit?.kind === 'structure' ? s.structures[hit.id] : null;
    this.map.getCanvas().style.cursor = hit || (s.tool === 'select' && !this.map.isMoving() && this.otherAt({ x: px, y: py })) ? 'pointer' : s.tool === 'select' ? '' : 'crosshair';

    switch (s.tool) {
      case 'road':
        // handled by RoadTools (it shows its own hints)
        this.layer.setGhost(null);
        this.layer.setHighlight(null);
        return;
      case 'ruler':
      case 'draw': {
        // handled by DrawTools; keep the map free of ghosts and highlights
        this.layer.setGhost(null);
        this.layer.setHighlight(null);
        this.map.getCanvas().style.cursor = 'crosshair';
        this.msg(s.tool === 'ruler'
          ? 'Ruler: click points to measure · double-click / Enter to finish · Backspace removes a point · Esc clears'
          : 'Draw: click to add points · double-click / Enter to finish · Backspace removes a point · Esc cancels');
        return;
      }
      case 'unstring': {
        // conductors only: the towers stay
        this.layer.setGhost(null);
        this.layer.setHighlight(hit ? { ...hit, mode: 'delete' } : null);
        if (hit) {
          const sp = s.spans[hit.id];
          const A = sp && s.structures[sp.a];
          const B = sp && s.structures[sp.b];
          this.msg(A && B ? `Click to unstring ${structureTag(A)} – ${structureTag(B)} (towers stay)` : 'Click to unstring this span');
        } else this.msg('Unstring: click a span to remove its conductors · the towers stay');
        return;
      }
      case 'select': {
        this.layer.setGhost(null);
        this.layer.setHighlight(hit ? { ...hit, mode: 'hover' } : null);
        this.msg(hit ? (hit.kind === 'structure' ? 'Click to inspect · Ctrl+click to select several' : 'Click to inspect') : '');
        return;
      }
      case 'bulldoze': {
        this.layer.setGhost(null);
        this.layer.setHighlight(hit ? { ...hit, mode: 'delete' } : null);
        this.msg(hit ? `Click to demolish ${hit.kind === 'span' ? 'this span' : DEF_BY_ID[s.structures[hit.id].defId].short}` : 'Bulldozer: click a structure or conductor', !!hit || true);
        return;
      }
      case 'move': {
        if (s.movingId) {
          const st = s.structures[s.movingId];
          if (!st) return;
          s.patchStructure(st.id, { lng: p.lng, lat: p.lat, elev: this.elev(p) }, true);
          const prob = this.moveProblem(useStore.getState().structures[st.id]);
          this.layer.setHighlight({ kind: 'structure', id: st.id, mode: prob ? 'delete' : 'hover' });
          this.msg(prob ?? `Click to drop · T rotate · right-click to cancel${this.costNote([p])}`, !prob);
        } else {
          this.layer.setHighlight(hitSt ? { kind: 'structure', id: hitSt.id, mode: 'hover' } : null);
          this.msg(hitSt ? 'Click to pick up' : 'Move: click a structure to pick it up');
        }
        this.layer.setGhost(null);
        return;
      }
      case 'connect': {
        const from = s.chainFrom ? s.structures[s.chainFrom] : null;
        this.layer.setHighlight(hitSt ? { kind: 'structure', id: hitSt.id, mode: 'hover' } : from ? { kind: 'structure', id: from.id, mode: 'select' } : null);
        if (from && hitSt && hitSt.id !== from.id) {
          const g = this.ghostSpan(from, hitSt);
          this.layer.setGhost({ structures: [], valid: [], spans: [{ A: from, B: hitSt, span: g.span, valid: g.chk.ok }] });
          this.msg(g.chk.ok ? `Click to string ${VOLTAGES[g.chk.voltage].label} conductors · ${g.chk.dist.toFixed(0)} m` : g.chk.reason, g.chk.ok);
        } else {
          this.layer.setGhost(null);
          this.msg(from ? 'Click the next structure to string conductors · right-click to stop' : 'Click a structure to start stringing conductors');
        }
        return;
      }
      case 'route': {
        const def = this.routeDef();
        const from = s.chainFrom ? s.structures[s.chainFrom] : null;
        if (!from) {
          this.layer.setHighlight(hitSt ? { kind: 'structure', id: hitSt.id, mode: 'hover' } : null);
          if (hitSt) {
            this.layer.setGhost(null);
            this.msg('Click to start the route from this structure');
          } else {
            const g = this.ghostStruct(DEF_BY_ID[ROUTE_END[def.id]], p, this.lastGhostRot);
            const prob = this.siteProblem(g) ?? this.rowProblem(g, []);
            this.layer.setGhost({ structures: [g], valid: [!prob], spans: [] });
            this.msg(prob ?? `Route (${def.short}): click the starting point${this.costNote([p])}`, !prob);
          }
          return;
        }
        this.layer.setHighlight({ kind: 'structure', id: from.id, mode: 'select' });
        const plan = this.planRoute(from, hitSt ?? p, hitSt && hitSt.id !== from.id ? hitSt : null);
        this.layer.setGhost({ structures: plan.structs, valid: plan.valid, spans: plan.spans });
        this.msg(plan.problem ?? `${(plan.len! / 1000).toFixed(2)} km · ${plan.structs.length} new structures · click to build${this.costNote(plan.structs)}`, !plan.problem);
        return;
      }
      case 'build': {
        const def = s.buildDefId ? DEF_BY_ID[s.buildDefId] : null;
        if (!def) return;
        const from = s.chainFrom ? s.structures[s.chainFrom] : null;
        if (hitSt && hitSt.id !== from?.id) {
          this.layer.setHighlight({ kind: 'structure', id: hitSt.id, mode: 'hover' });
          if (from && s.autoConnect) {
            const g = this.ghostSpan(from, hitSt);
            this.layer.setGhost({ structures: [], valid: [], spans: [{ A: from, B: hitSt, span: g.span, valid: g.chk.ok }] });
            this.msg(g.chk.ok ? `Click to connect to ${DEF_BY_ID[hitSt.defId].short} · ${g.chk.dist.toFixed(0)} m` : g.chk.reason, g.chk.ok);
          } else {
            this.layer.setGhost(null);
            this.msg(`Click to continue the line from this ${DEF_BY_ID[hitSt.defId].short}`);
          }
          return;
        }
        this.layer.setHighlight(from ? { kind: 'structure', id: from.id, mode: 'select' } : null);
        let rot = s.ghostRot;
        if (rot == null) {
          if (from) rot = def.role === 'line' ? bearingDeg(from, p) : bearingDeg(p, from);
          else rot = this.lastGhostRot;
        }
        this.lastGhostRot = rot;
        const g = this.ghostStruct(def, p, rot);
        let prob = this.siteProblem(g);
        const spans: GhostState['spans'] = [];
        if (from && s.autoConnect) {
          const gs = this.ghostSpan(from, g);
          // the tower's centre must not stand inside another line's right-of-way
          const row = gs.chk.ok ? this.rowProblem(g, [{ other: from, voltage: gs.span.voltage }]) : null;
          spans.push({ A: from, B: g, span: gs.span, valid: gs.chk.ok });
          if (!prob && !gs.chk.ok) prob = gs.chk.reason;
          if (!prob && row) prob = row;
          if (!prob) {
            const V = VOLTAGES[gs.span.voltage];
            this.msg(`${def.short} · ${V.label} · span ${gs.chk.dist.toFixed(0)} m · click to place, right-click to end line${this.costNote([p])}`, true);
          }
        } else if (!prob) {
          prob = this.rowProblem(g, []);
          if (!prob) this.msg(`${def.short} · T to rotate · click to place${this.costNote([p])}`, true);
        }
        if (prob) this.msg(prob, false);
        this.layer.setGhost({ structures: [g], valid: [!prob], spans });
        return;
      }
    }
  }

  // ------------------------------------------------------------------ actions

  /** A crossing or an access road under a screen point, as an explorer key. */
  private otherAt(px: { x: number; y: number }): string | null {
    const x = crossingAt(this.map, px);
    const r = x ? null : runtime.roads?.drawnAt(px);
    return x ? keyOf('x', x) : r ? keyOf('r', r) : null;
  }

  private onClick = (e: MapMouseEvent) => {
    const s = useStore.getState();
    const p = e.lngLat;
    const hit = this.live(this.layer.pick(e.point.x, e.point.y, s.tool === 'select' || s.tool === 'bulldoze' || s.tool === 'unstring', s.tool === 'unstring'));
    const hitSt = hit?.kind === 'structure' ? s.structures[hit.id] : null;

    switch (s.tool) {
      case 'select': {
        const ev = e.originalEvent as MouseEvent;
        const other = hit ? null : this.otherAt(e.point);
        if ((ev.ctrlKey || ev.metaKey) && hit?.kind === 'structure') s.toggleMulti(hit.id);
        else if ((ev.ctrlKey || ev.metaKey) && (hit || other)) s.toggleKey(hit ? keyOf('c', hit.id) : other!);
        else if (ev.ctrlKey || ev.metaKey) break; // Ctrl+click on empty ground keeps the selection
        else s.choose(hit ? keyOf(hit.kind === 'structure' ? 's' : 'c', hit.id) : other);
        break;
      }
      case 'bulldoze':
        if (hit?.kind === 'structure') s.removeStructure(hit.id);
        else if (hit?.kind === 'span') s.removeSpan(hit.id);
        break;
      case 'unstring':
        if (hit?.kind === 'span') s.removeSpan(hit.id);
        break;
      case 'move':
        if (s.movingId) {
          const h = useHud.getState();
          if (!h.ok) return;
          s.set({ movingId: null, moveOrigin: null, selected: { kind: 'structure', id: s.movingId } });
        } else if (hitSt) {
          s.set({ movingId: hitSt.id, moveOrigin: { lng: hitSt.lng, lat: hitSt.lat, rotation: hitSt.rotation } });
        }
        break;
      case 'connect':
        if (!hitSt) return;
        if (s.chainFrom && s.chainFrom !== hitSt.id) {
          const err = s.connect(s.chainFrom, hitSt.id);
          if (err) return this.msg(err, false);
        }
        s.set({ chainFrom: hitSt.id });
        break;
      case 'route': {
        if (!s.chainFrom) {
          if (hitSt) s.set({ chainFrom: hitSt.id });
          else {
            const def = this.routeDef();
            const g = this.ghostStruct(DEF_BY_ID[ROUTE_END[def.id]], p, this.lastGhostRot);
            if (this.siteProblem(g) || this.rowProblem(g, [])) return;
            const { id: _i, builtAt: _b, ...rest } = g;
            s.set({ chainFrom: s.placeStructure(rest) });
          }
          break;
        }
        const from = s.structures[s.chainFrom];
        const plan = this.planRoute(from, hitSt ?? p, hitSt && hitSt.id !== from.id ? hitSt : null);
        if (plan.problem || !plan.nodes) return;
        const t0 = performance.now();
        const ids = new Map<string, string>();
        plan.nodes.forEach((n, i) => {
          if (useStore.getState().structures[n.id]) ids.set(n.id, n.id);
          else {
            const { id: _i, builtAt: _b, ...rest } = n;
            ids.set(n.id, useStore.getState().placeStructure(rest, t0 + i * 110));
          }
        });
        for (let i = 0; i < plan.nodes.length - 1; i++) {
          useStore.getState().connect(ids.get(plan.nodes[i].id)!, ids.get(plan.nodes[i + 1].id)!, t0 + (i + 1) * 110 + 300);
        }
        const last = ids.get(plan.nodes[plan.nodes.length - 1].id)!;
        s.set({ chainFrom: last });
        break;
      }
      case 'build': {
        const def = s.buildDefId ? DEF_BY_ID[s.buildDefId] : null;
        if (!def) return;
        if (hitSt && hitSt.id !== s.chainFrom) {
          if (s.chainFrom && s.autoConnect) {
            const err = s.connect(s.chainFrom, hitSt.id);
            if (err) return this.msg(err, false);
          }
          s.set({ chainFrom: hitSt.id });
          break;
        }
        if (!useHud.getState().ok) return;
        const g = this.ghostStruct(def, p, this.lastGhostRot);
        if (this.siteProblem(g)) return;
        const { id: _i, builtAt: _b, ...rest } = g;
        const id = s.placeStructure({ ...rest, manualRot: s.ghostRot != null });
        if (s.chainFrom && s.autoConnect) s.connect(s.chainFrom, id);
        s.set({ chainFrom: id, ghostRot: null });
        break;
      }
    }
    this.refresh();
  };

  /** Right-click: the menu of what is there, or a step back out of the tool in use. */
  private rightClick(e: MouseEvent) {
    const s = useStore.getState();
    if (s.tool !== 'select' || s.movingId || s.chainFrom || !runtime.menu) return this.cancel();
    const r = this.map.getCanvasContainer().getBoundingClientRect();
    const px = { x: e.clientX - r.left, y: e.clientY - r.top };
    const hit = this.live(this.layer.pick(px.x, px.y, true, false));
    const key = hit ? keyOf(hit.kind === 'structure' ? 's' : 'c', hit.id) : this.otherAt(px);
    if (key && !selectedKeys(s).includes(key)) s.choose(key);
    runtime.menu({ x: e.clientX, y: e.clientY }, key, this.map.unproject([px.x, px.y]));
  }

  /** Right-click with a tool / Escape: step back out of the current action. */
  cancel() {
    // ruler / draw: finish or clear what is in progress first
    if (runtime.draw?.cancel()) return;
    if (runtime.roads?.cancel()) return;
    const s = useStore.getState();
    if (s.movingId && s.moveOrigin) {
      s.patchStructure(s.movingId, { ...s.moveOrigin, elev: this.elev(s.moveOrigin) }, true);
      s.set({ movingId: null, moveOrigin: null });
    } else if (s.chainFrom) {
      s.set({ chainFrom: null, ghostRot: null });
    } else if (s.tool !== 'select') {
      s.setTool('select');
    } else {
      s.choose(null);
    }
    this.msg('');
    this.refresh();
  }

  rotate(deg: number) {
    const s = useStore.getState();
    if ((s.tool === 'build' || s.tool === 'route') && !s.movingId) s.set({ ghostRot: (((s.ghostRot ?? this.lastGhostRot) + deg) % 360 + 360) % 360 });
    else s.rotateSelected(deg);
    this.refresh();
  }
}
