import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LabelSettings, LIMITS, SPAN_FIELDS, STRUCTURE_FIELDS } from '../core/labels';
import { useHud, useStore } from '../core/store';
import { Icon } from './Icons';
import type { IconName } from './iconData';
import { closeLabels, freeLabels, resetLabels, setLabels, useLabels, useLabelsUi } from './labelsView';
import './labels.css';

// The Labels window: what the labels of structures and spans say and how they look, and the
// symbols on the plan. It stays beside the map and the profile, which follow every change at once.

export function LabelsHost() {
  const open = useLabelsUi((s) => s.open);
  return open ? createPortal(<LabelsWindow />, document.body) : null;
}

const Tick = ({ label, v, on, title }: { label: string; v: boolean; on: (v: boolean) => void; title?: string }) => (
  <label className="lab-tick" title={title}><input type="checkbox" checked={v} onChange={(e) => on(e.target.checked)} /> {label}</label>
);

function Slide({ k, label, step = 1, unit = ' px', title }: { k: keyof typeof LIMITS; label: string; step?: number; unit?: string; title?: string }) {
  const v = useLabels((s) => s[k]);
  return (
    <label className="lab-row" title={title}>
      <span>{label}</span>
      <input type="range" min={LIMITS[k][0]} max={LIMITS[k][1]} step={step} value={v} onChange={(e) => setLabels({ [k]: Number(e.target.value) })} />
      <output>{step < 1 ? v.toFixed(1) : v}{unit}</output>
    </label>
  );
}

function Pick<K extends 'back' | 'side' | 'in3d' | 'symbols'>({ k, label, options }: { k: K; label: string; options: [LabelSettings[K], string][] }) {
  const v = useLabels((s) => s[k]);
  return (
    <label className="lab-row">
      <span>{label}</span>
      <select value={v} onChange={(e) => setLabels({ [k]: e.target.value })}>{options.map(([id, t]) => <option key={id} value={id}>{t}</option>)}</select>
    </label>
  );
}

function LabelsWindow() {
  const o = useLabels();
  const placing = useLabelsUi((s) => s.placing);
  const names = useStore((s) => s.env.towerNames);
  const zoom = useHud((s) => s.zoom);
  const byHand = useStore((s) => Object.keys(s.explorer.labels ?? {}).length);
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);

  const inside = (p: { x: number; y: number }) => {
    const { offsetWidth: w = 330 } = box.current ?? {};
    return { x: Math.max(8, Math.min(window.innerWidth - w - 8, p.x)), y: Math.max(8, Math.min(window.innerHeight - 80, p.y)) };
  };
  // it opens at the right of the map, under the tools
  useLayoutEffect(() => {
    const r = document.querySelector('.centre')?.getBoundingClientRect();
    setAt(inside({ x: (r?.right ?? window.innerWidth) - 330 - 64, y: (r?.top ?? 100) + 10 }));
    const back = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const fit = () => setAt((p) => p && inside(p));
    window.addEventListener('resize', fit);
    return () => { window.removeEventListener('resize', fit); if (back?.isConnected) back.focus(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Esc ends placing first, wherever the keyboard is
  useEffect(() => {
    if (!placing) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); useLabelsUi.setState({ placing: false }); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [placing]);

  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('button') || !at) return;
    const el = e.currentTarget;
    const from = { x: e.clientX - at.x, y: e.clientY - at.y };
    el.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => setAt(inside({ x: m.clientX - from.x, y: m.clientY - from.y }));
    const end = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };
  // the app's own keys are for the map, not for this window
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') closeLabels();
    if (!(e.ctrlKey || e.metaKey)) e.stopPropagation();
  };
  const flip = <T extends string>(list: T[], id: T, on: boolean) => (on ? [...list, id] : list.filter((q) => q !== id));

  return (
    <div ref={box} className="lab-win panel" role="dialog" aria-label="Labels and symbols" tabIndex={-1} onKeyDown={key} style={{ left: at?.x ?? 0, top: at?.y ?? 0, maxHeight: `calc(100vh - ${(at?.y ?? 0) + 8}px)`, visibility: at ? undefined : 'hidden' }}>
      <div className="lab-head" onPointerDown={drag}>
        <b>Labels and symbols</b>
        <button className="tb-btn" onClick={closeLabels} aria-label="Close" title="Close (Esc)"><Icon name="close" /></button>
      </div>
      <div className="lab-body">
        <fieldset>
          <legend>Structures</legend>
          <div className="lab-two">
            <Tick label="On the map" v={names} on={(v) => useStore.getState().setEnv({ towerNames: v })} title="The same as Structure names on the View tab" />
            <Tick label="In plan and profile" v={o.inProfile} on={(inProfile) => setLabels({ inProfile })} />
          </div>
          <div className="lab-two" role="group" aria-label="Structure labels show">
            {STRUCTURE_FIELDS.map((f) => <Tick key={f.id} label={f.label} v={o.fields.includes(f.id)} on={(v) => setLabels({ fields: flip(o.fields, f.id, v) })} title={HELP[f.id]} />)}
          </div>
        </fieldset>
        <fieldset>
          <legend>Spans</legend>
          <div className="lab-two">
            <Tick label="On the map" v={o.spansOnMap} on={(spansOnMap) => setLabels({ spansOnMap })} />
            <Tick label="In plan and profile" v={o.spansInProfile} on={(spansInProfile) => setLabels({ spansInProfile })} />
          </div>
          <div className="lab-two" role="group" aria-label="Span labels show">
            {SPAN_FIELDS.map((f) => <Tick key={f.id} label={f.label} v={o.spanFields.includes(f.id)} on={(v) => setLabels({ spanFields: flip(o.spanFields, f.id, v) })} />)}
          </div>
        </fieldset>
        <fieldset>
          <legend>Look</legend>
          <Slide k="size" label="Text size" />
          <div className="lab-row">
            <span id="lab-ink">Text colour</span>
            <span className="lab-ink">
              <input type="color" aria-labelledby="lab-ink" value={o.color ?? '#ffffff'} onChange={(e) => setLabels({ color: e.target.value })} />
              {o.color ? <button className="btn" onClick={() => setLabels({ color: null })} title="Back to the standard colour of each view">Standard</button> : <span className="muted">Standard</span>}
            </span>
          </div>
          <Pick k="back" label="Behind the text" options={[['outline', 'Outline'], ['box', 'Box'], ['none', 'Nothing']]} />
          <Pick k="in3d" label="In the 3D view" options={[['same', 'The same labels'], ['name', 'First line only, no spans'], ['none', 'No labels']]} />
        </fieldset>
        <fieldset>
          <legend>Position</legend>
          <Pick k="side" label="Place labels" options={[['above', 'Above'], ['right', 'On the right'], ['left', 'On the left'], ['below', 'Below'], ['free', 'Where there is room']]} />
          <Slide k="gap" label="Distance" />
          <Tick label="Leave out labels that would overlap" v={o.avoid} on={(avoid) => setLabels({ avoid })} />
          <div className="lab-hand">
            <button className={`btn${placing ? ' on' : ''}`} aria-pressed={placing} onClick={() => useLabelsUi.setState({ placing: !placing })} title="Drag labels on the map or in the profile"><Icon name="move" /> {placing ? 'Stop moving labels' : 'Move labels by hand'}</button>
            {byHand > 0 && <button className="btn" onClick={freeLabels} title="Every label goes back to its automatic place. Undo brings them back.">Put {byHand} back</button>}
          </div>
          {placing && <p className="muted" role="status">Drag a label, or go to it with Tab and use the arrow keys (Shift = farther). Double-click it, or press Delete, to place it automatically again. Esc stops.</p>}
        </fieldset>
        <fieldset>
          <legend>Zoom</legend>
          <Slide k="from" label="First line from" step={0.5} unit="" />
          <Slide k="moreFrom" label="Other lines from" step={0.5} unit="" />
          <Slide k="spansFrom" label="Spans from" step={0.5} unit="" />
          <p className="muted">The map is at zoom {zoom.toFixed(1)} now. A larger number is closer.</p>
        </fieldset>
        <fieldset>
          <legend>Structure symbols on the plan</legend>
          <Pick k="symbols" label="Symbols" options={[['none', 'None'], ['shapes', 'Square and circle'], ['icons', 'Structure icons']]} />
          {o.symbols !== 'none' && <><Slide k="symbolSize" label="Size" /><Slide k="symbolsFrom" label="From zoom" step={0.5} unit="" /></>}
          <SymbolKey icons={o.symbols === 'icons'} />
        </fieldset>
      </div>
      <div className="lab-foot">
        <button className="btn" onClick={resetLabels} title="All settings of this window as they were at first. Labels moved by hand stay.">Reset</button>
        <button className="btn" onClick={closeLabels}>Close</button>
      </div>
    </div>
  );
}

const HELP: Partial<Record<(typeof STRUCTURE_FIELDS)[number]['id'], string>> = {
  code: 'The type code typed for the structure, or its usual name while none is typed',
  station: 'Distance from the start of its line. Empty on the map for a structure on several lines',
  elev: 'The surveyed elevation if there is one, else from the terrain',
  angle: 'Change of direction, R or L. Left out where the line goes straight on',
  wind: 'Half of the spans on both sides',
};

/** What the symbols mean, on the plan and in the profile. */
function SymbolKey({ icons }: { icons: boolean }) {
  const mark = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 };
  const type: [IconName, string][] = [['suspension', 'Suspension tower'], ['angle', 'Angle tower'], ['deadEnd', 'Tension or dead-end tower'], ['crossingTower', 'Crossing tower'], ['steelPole', 'Steel pole'], ['substation', 'Substation']];
  return (
    <ul className="lab-key" aria-label="Key">
      {icons ? type.map(([n, t]) => <li key={n}><Icon name={n} /> {t}</li>) : (
        <>
          <li><svg viewBox="0 0 24 16"><circle cx={12} cy={8} r={5} {...mark} /></svg> Wires hang from it (suspension, poles)</li>
          <li><svg viewBox="0 0 24 16"><rect x={7} y={3} width={10} height={10} {...mark} /></svg> Wires end at it (angle, tension, dead-end, stations)</li>
        </>
      )}
    </ul>
  );
}
