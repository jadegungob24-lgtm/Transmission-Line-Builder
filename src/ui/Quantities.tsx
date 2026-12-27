import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEF_BY_ID } from '../catalog/structures';
import { lineMeta, MAX_LINE_M } from '../core/explorer';
import type { TowerType } from '../core/lineDesign';
import { structureTag, useStore } from '../core/store';
import { setHw } from '../core/structureEdits';
import { angleText, spanOwners } from '../core/structureList';
import { Counts, DOUBLE_CIRCUIT_230, EVERY_KEYS, InsulatorKey, INSULATORS, LineInsulators, MAX_PER_SET, MAX_PLUS, QTY_COLUMNS, SET_KEYS, Takeoff, TakeoffRow } from '../core/takeoff';
import type { Structure } from '../core/types';
import { lineTakeoff } from '../network/lineTakeoff';
import { traceLines } from '../network/lines';
import { towerTypeOf } from '../network/loadSpans';
import { chainage } from '../network/profile';
import { Positions, WireLengths, wireLengths } from '../network/wireLengths';
import { runExport, say } from './actions';
import { RulesDialog } from './QuantityRules';
import { applyNow } from './StructureListDialog';
import { rowKeys } from './TowerTypes';
import './quantities.css';
import './wireLengths.css';

// Quantities of a line: the tower type at each structure, the hardware counted there, and the
// totals, insulators and wire lengths that follow. The working is in core/takeoff.ts. Typed
// values are kept with the structures, the same ones the Structure list uses.

const whole = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 0 });
const metres = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** A count that may not come out whole: 118.61, and what to order for it. */
const some = (v: number) => (Math.abs(v - Math.round(v)) < 1e-6 ? whole(v) : `${v.toFixed(2)} (order ${whole(Math.ceil(v))})`);

/** A field that takes its value when left or on Enter. What cannot be used stays, marked, until corrected. */
function Field({ value, hint, label, title, bad: flag, off, words, row, col, read, onSave }: {
  value: string; hint?: string; label: string; title?: string; bad?: boolean; off?: boolean; words?: boolean; row?: number; col?: number;
  /** What is wrong with a text, or null. */
  read: (s: string) => string | null; onSave: (s: string) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const wrong = text.trim() === value ? null : read(text);
  const done = () => { if (!wrong && text.trim() !== value) onSave(text.trim()); };
  return (
    <input
      data-row={row} data-col={col} className={`${words ? 'word' : ''}${flag ? ' flag' : ''}`} inputMode={words ? 'text' : 'decimal'} maxLength={words ? 40 : 12}
      disabled={off} placeholder={hint} value={text} aria-label={label} title={wrong ?? title} aria-invalid={!!wrong}
      onChange={(e) => setText(e.target.value)} onBlur={done}
      onKeyDown={(e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape' && text !== value) { e.stopPropagation(); setText(value); } }}
    />
  );
}

const readCount = (s: string) => (!s.trim() || (/^\d{1,3}$/.test(s.trim())) ? null : 'Enter a whole number from 0 to 999, or leave it empty');
const readPieces = (max: number) => (s: string) => (!s.trim() || (/^\d+$/.test(s.trim()) && Number(s) <= max) ? null : `Enter a whole number from 0 to ${max}, or leave it empty`);
const readPer = readPieces(MAX_PER_SET);
const readPlus = readPieces(MAX_PLUS);
const readLength = (s: string) => {
  const v = Number(s.replace(/[,\s]/g, ''));
  return !s.trim() || (isFinite(v) && v > 0 && v <= MAX_LINE_M) ? null : 'Enter a length above 0 m, or leave it empty';
};

function typeNote(r: TakeoffRow): string | undefined {
  if (r.aboveMax != null) return `The line angle is above the ${r.aboveMax}° limit of ${r.type}${r.typeNote === 'differs' ? `. The angle gives ${r.byAngle}` : ''}`;
  if (r.typeNote === 'differs') return `The line angle gives ${r.byAngle}`;
  if (r.typeNote === 'unknown') return 'Not in the tower types, so it is not counted';
  if (r.typeNote === 'none') return 'No tower type covers this angle, so it is not counted';
  return undefined;
}

const QtyRow = memo(function QtyRow({ st, r, i, inner, spanOff, on, onHw, onType }: {
  st: Structure; r: TakeoffRow; i: number; inner: boolean; spanOff: boolean; on: boolean;
  onHw: (id: string, key: string, v: string) => void; onType: (id: string, v: string) => void;
}) {
  const tag = structureTag(st);
  const note = typeNote(r);
  return (
    <tr className={`${on ? 'on' : ''}${r.aboveMax != null ? ' q-over' : ''}`}>
      <th scope="row" className="ls-name sl-name">
        <button className="link" title="Select it" onClick={() => useStore.getState().set({ selected: { kind: 'structure', id: st.id }, multi: [] })}>{tag}</button>
      </th>
      <td className="r">{chainage(r.station, 2)}</td>
      <td className="r">{r.span == null ? '' : metres(r.span)}</td>
      <td className="r">{metres(r.wind)}</td>
      <td className="r q-angle" title={r.angle == null ? undefined : r.aboveMax != null ? note : `${r.angle.toFixed(4)}°`}>{r.angle == null ? '' : angleText(r.angle)}</td>
      <td>
        <Field
          words row={i} col={0} value={st.typeCode ?? ''} hint={inner ? r.byAngle ?? 'No type' : DEF_BY_ID[st.defId].role === 'line' ? 'End' : DEF_BY_ID[st.defId].short}
          label={`Tower type, ${tag}`} bad={!!note} title={note ?? (inner && !st.typeCode ? 'Chosen by the line angle. Type a code to set it by hand' : undefined)}
          read={() => null} onSave={(v) => onType(st.id, v)}
        />
        {r.aboveMax != null ? <span className="q-note" title={note}>max {r.aboveMax}°</span> : r.typeNote === 'differs' && <span className="q-note" title={note}>{r.byAngle}?</span>}
      </td>
      {QTY_COLUMNS.map((c, k) => {
        const off = !!c.span && spanOff;
        const auto = r.auto[c.key];
        const odd = c.key === 'jumperSpacer' && r.spacerNoJumper;
        return (
          <td key={c.key}>
            <Field
              row={i} col={k + 1} value={off ? '' : String(st.list?.hw?.[c.key] ?? '')} hint={off || auto == null ? undefined : String(auto)} off={off}
              label={`${c.label}, ${tag}`} bad={odd} title={odd ? 'Counted at a tower with no jumper strings' : auto != null && st.list?.hw?.[c.key] == null ? 'Worked out. Type a number to replace it' : undefined}
              read={readCount} onSave={(v) => onHw(st.id, c.key, v)}
            />
          </td>
        );
      })}
    </tr>
  );
});

/** The counts to fill in: those of the tower type and those every tower has, where nothing is typed. */
function fillOf(line: Takeoff, structures: Record<string, Structure>, towers: TowerType[], sets: Record<string, Counts>, every: Counts) {
  const patches: Record<string, Partial<Structure>> = {};
  let n = 0;
  line.rows.forEach((r, i) => {
    const st = structures[r.id];
    if (!st || patches[r.id]) return;
    const type = i > 0 && i < line.rows.length - 1 ? (st.typeCode ? towerTypeOf(st.typeCode, towers)?.code : r.byAngle) : null;
    const add: Counts = {};
    if (type) for (const k of SET_KEYS) if (sets[type]?.[k] != null) add[k] = sets[type][k];
    for (const k of EVERY_KEYS) if (every[k] != null) add[k] = every[k];
    for (const k of Object.keys(add)) if (st.list?.hw?.[k] != null) delete add[k];
    if (Object.keys(add).length) { patches[r.id] = setHw(st, add); n += Object.keys(add).length; }
  });
  return { patches, n };
}

function Results({ t, line: at, own, curve }: { t: Takeoff; line: string; own?: LineInsulators; curve: WireLengths | null }) {
  const set = (k: InsulatorKey, part: 'per' | 'plus', v: string) =>
    useStore.getState().setLineInsulators(at, { ...own, [k]: { ...own?.[k], [part]: v ? Number(v) : undefined } });
  const line = (label: string, v: string, title?: string) => <tr key={label} title={title}><th scope="row">{label}</th><td className="r">{v}</td></tr>;
  return (
    <div className="q-results">
      <table>
        <caption>Towers by type</caption>
        <tbody>
          {t.types.map((q) => line(q.code, whole(q.count)))}
          {line('Total', whole(t.towers))}
        </tbody>
      </table>
      <table>
        <caption>Insulators (pieces)</caption>
        <thead><tr><th>String</th><th className="r">Sets</th><th className="r">In a set</th><th className="r">Add</th><th className="r">Total</th></tr></thead>
        <tbody>
          {INSULATORS.map(({ key, label }) => {
            const q = t.insulators[key];
            return (
              <tr key={key}>
                <th scope="row">{label}</th>
                <td className="r">{whole(q.sets)}</td>
                <td><Field key={at} value={String(own?.[key]?.per ?? '')} hint={String(q.per)} label={`${label} insulators in a set`} title="From the rules. Type a number to use it for this line only" read={readPer} onSave={(v) => set(key, 'per', v)} /></td>
                <td><Field key={at} value={String(own?.[key]?.plus ?? '')} hint="0" label={`${label} insulators to add`} title="Pieces to add to the total of this line, such as spares" read={readPlus} onSave={(v) => set(key, 'plus', v)} /></td>
                <td className="r">{whole(q.total)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <table>
        <caption>Conductor</caption>
        <tbody>
          {line('Length, all wires (m)', metres(t.conductor.length))}
          {line('Added for sag (m)', metres(t.conductor.extra))}
          {line('Total (m)', metres(t.conductor.total))}
          {line('Joints', some(t.conductor.joints), 'From the length before the sag is added')}
          {line('Repair sleeves', some(t.conductor.sleeves))}
        </tbody>
      </table>
      <table>
        <caption>OPGW</caption>
        <tbody>
          {line('Length, all wires (m)', metres(t.opgw.length))}
          {line('Added for sag (m)', metres(t.opgw.extra))}
          {line('Total (m)', metres(t.opgw.total))}
        </tbody>
      </table>
      {curve && <Curve w={curve} t={t} />}
    </div>
  );
}

const drawn = ({ min, max }: Positions) => (min === max ? whole(min) : `${whole(min)} to ${whole(max)}`);
/** The wires along the curve they hang in, beside the approved totals. Only to compare: nothing is ordered by it. */
function Curve({ w, t }: { w: WireLengths; t: Takeoff }) {
  const rules = useStore((s) => s.design.takeoff!);
  const signed = (v: number, digits: number) => `${v < 0 ? '−' : '+'}${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
  const row = (label: string, of: (length: number, total: number) => string) => (
    <tr><th scope="row">{label}</th><td className="r">{of(w.conductor!, t.conductor.total)}</td><td className="r">{of(w.opgw!, t.opgw.total)}</td></tr>
  );
  const { phases, bundle, gwWires } = rules;
  const other = [
    ...(w.phases.min !== phases || w.phases.max !== phases ? [`${drawn(w.phases)} phase positions are drawn, the rules count ${phases}`] : []),
    ...(w.gw.min !== gwWires || w.gw.max !== gwWires ? [`${drawn(w.gw)} OPGW drawn, the rules count ${gwWires}`] : []),
  ];
  const usual = [...(w.usualC ? [`the conductor on ${whole(w.usualC)} spans`] : []), ...(w.usualGw ? [`the OPGW on ${whole(w.usualGw)} spans`] : [])];
  return (
    <div className="q-curve">
      {w.conductor == null || w.opgw == null ? (
        <><b>Length by sag curve</b><p className="small">Cannot be worked out: the ground elevation of {whole(w.missing.length)} structure{w.missing.length === 1 ? ' is' : 's are'} missing.</p></>
      ) : (
        <table>
          <caption>Length by sag curve (to compare)</caption>
          <thead><tr><th scope="col">Everyday sag</th><th scope="col" className="r">Conductor</th><th scope="col" className="r">OPGW</th></tr></thead>
          <tbody>
            {row('Along the curve, all wires (m)', (l) => metres(l))}
            {row('Total by the rules (m)', (_, total) => metres(total))}
            {row('Curve against the rules (m)', (l, total) => signed(l - total, 2))}
            {row('Curve against the rules (%)', (l, total) => (total ? `${signed(((l - total) / total) * 100, 2)}` : 'Not worked out'))}
          </tbody>
        </table>
      )}
      <p className="muted small">The quantities stay on the rules. The curve has {bundle} wire{bundle === 1 ? '' : 's'} in each phase, and no jumpers, joints or waste.</p>
      {t.used !== t.length && <p className="small">The rules use the length for wires typed above, the curve uses the line as it is drawn.</p>}
      {other.length > 0 && <p className="small">Not the same number of wires, so the difference is not only sag: {other.join('; ')}.</p>}
      {usual.length > 0 && <p className="small">No everyday sag value is entered for {usual.join(' and ')}, so the usual one of the voltage class is used there.</p>}
    </div>
  );
}

export function QuantitiesPanel() {
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const design = useStore((s) => s.design);
  const crs = useStore((s) => s.crs);
  const meta = useStore((s) => s.explorer.lines);
  const selected = useStore((s) => s.selected);
  const [pick, setPick] = useState<string | null>(null);
  const [rules, setRules] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => traceLines(structures, spans), [structures, spans]);
  const routes = useMemo(() => lines.map((l) => l.route), [lines]);
  const owners = useMemo(() => spanOwners(routes, structures), [routes, structures]);
  const at = Math.max(0, lines.findIndex((l) => l.spans.includes(pick ?? '')));
  const line = lines[at];
  const own = line && lineMeta(line.spans, line.first, meta);
  const t = useMemo(() => (line ? lineTakeoff(routes, at, structures, spans, design, own) : null),
    [routes, at, structures, spans, design, own?.length, own?.insulators, crs]); // eslint-disable-line react-hooks/exhaustive-deps

  const bundle = design.takeoff?.bundle;
  const curve = useMemo(() => (line && bundle ? wireLengths(line.spans, structures, spans, design, bundle) : null), [line, structures, spans, design, bundle]);

  const onHw = useCallback((id: string, key: string, v: string) => {
    const st = useStore.getState().structures[id];
    if (st) applyNow({ [id]: setHw(st, { [key]: v === '' ? undefined : Number(v) }) });
  }, []);
  const onType = useCallback((id: string, v: string) => { applyNow({ [id]: { typeCode: v || undefined } }); }, []);

  if (!line) return <p className="dock-empty">No lines yet. Connect structures into a line, and its quantities are worked out here.</p>;
  if (!design.takeoff) {
    const start = () => {
      const now = useStore.getState().design;
      const { rules: r, towers } = DOUBLE_CIRCUIT_230();
      // the project's own tower types stay as they are
      useStore.getState().setDesign({ ...now, takeoff: r, towers: now.towers.length ? now.towers : towers });
    };
    return (
      <div className="dock-empty q-start">
        <p>Quantities need rules first: how a tower type follows from the line angle, how many insulators are in a string, how many wires each phase has.</p>
        <p>Start with the rules for a 230 kV double circuit line with four wires per phase, then change what is different. They apply to this project only, and its Excel schedule then uses them too.</p>
        <button className="btn" onClick={start}>Use the 230 kV double circuit rules</button>
      </div>
    );
  }
  if (!t) return null;

  const fill = () => {
    const { patches, n } = fillOf(t, structures, design.towers, design.takeoff!.sets, design.takeoff!.every);
    if (!n) return say('Nothing to fill in: these counts are all there already');
    applyNow(patches);
    say(`Filled in ${n} counts. Undo takes them out again.`);
  };
  const name = (l: typeof line) => lineMeta(l.spans, l.first, meta).name ?? `${structureTag(structures[l.route[0]])} to ${structureTag(structures[l.route[l.route.length - 1]])}`;
  const differs = t.rows.filter((r) => r.typeNote === 'differs').length;
  const above = t.rows.filter((r) => r.aboveMax != null);
  const uncounted = t.rows.filter((r) => r.typeNote === 'unknown' || r.typeNote === 'none').length;
  const odd = t.rows.filter((r) => r.spacerNoJumper).length;
  const tagOf = (id: string) => structureTag(structures[id]);
  const round = Math.ceil(t.length / 1000 - 1e-9) * 1000;
  const blanks = QTY_COLUMNS.filter((c) => t.empty[c.key] > 0);
  const noRule = !design.towers.some((q) => q.over != null);
  const s = (n: number) => (n === 1 ? '' : 's');
  const diff = own?.length ? ((t.used - t.length) / t.length) * 100 : 0;
  const notes = [
    // it stays as typed when the line is changed or cut in two
    ...(diff < -0.05 || diff > 10 ? [`The length typed for the wires is ${Math.abs(diff).toFixed(1)}% ${diff < 0 ? 'shorter' : 'longer'} than the line. Check that it is still right.`] : []),
    ...(noRule ? ['No tower type has a "chosen above" angle, so types are not chosen by the line angle. Set them in Rules.'] : []),
    ...(differs ? [`${differs} tower type${s(differs)} typed by hand differ${differs === 1 ? 's' : ''} from the line angle rule.`] : []),
    ...(odd ? [`Jumper spacers are counted at ${odd} tower${s(odd)} with no jumper strings. If a tower needs none, type 0 there.`] : []),
    ...t.longRuns.map((r) => `${r.count} suspension towers in a row, ${tagOf(r.from)} to ${tagOf(r.to)}. The rules allow ${design.takeoff!.maxSuspension} before a tension tower.`),
    ...(t.boxGaps.length ? [`More than ${whole(design.takeoff!.boxEvery)} m without a joint box: ${t.boxGaps.map((g) => `${tagOf(g.from)} to ${tagOf(g.to)} (${whole(g.m)} m)`).join(', ')}.`] : []),
    ...(uncounted && !noRule ? [`${uncounted} structure${s(uncounted)} ${uncounted === 1 ? 'is' : 'are'} not counted as a tower type.`] : []),
    ...(blanks.length ? [`Empty fields count as 0: ${blanks.map((c) => `${c.label.replace(/^(Conductor|OPGW|Grounding) /, (m) => (m === 'OPGW ' ? m : ''))} (${t.empty[c.key]})`).join(', ')}.`] : []),
  ];
  const groups = QTY_COLUMNS.reduce<{ name: string; n: number }[]>((g, c) => {
    const n = c.group ?? '';
    if (g.length && g[g.length - 1].name === n) g[g.length - 1].n++; else g.push({ name: n, n: 1 });
    return g;
  }, []);
  const on = selected?.kind === 'structure' ? selected.id : null;

  return (
    <div className="schedule quantities" ref={box}>
      <div className="dock-bar">
        <label className="q-pick">
          <span className="muted">Line</span>
          <select className="crs-select" value={at} onChange={(e) => setPick(lines[Number(e.target.value)].first)}>
            {lines.map((l, i) => <option key={l.first} value={i}>{name(l)}</option>)}
          </select>
        </label>
        <span className="muted">{metres(t.length)} m</span>
        <label className="q-pick" title="The conductor and OPGW are worked out for this length">
          <span className="muted">Length for wires (m)</span>
          <Field key={line.first} value={own?.length ? String(own.length) : ''} hint={t.length.toFixed(2)} label="Length for wires (m)" read={readLength}
            onSave={(v) => useStore.getState().setLineLength(line.first, v ? Number(v.replace(/[,\s]/g, '')) : null)} />
        </label>
        {!own?.length && round > t.length && (
          <button className="btn" title="Work out the wires for a whole number of kilometres" onClick={() => useStore.getState().setLineLength(line.first, round)}>Round up to {whole(round)}</button>
        )}
        {!!own?.length && <span className="muted">{diff >= 0 ? '+' : '−'}{Math.abs(diff).toFixed(1)}% of the line</span>}
        <span className="tb-gap" />
        <button className="btn" onClick={fill} title="Fill in the empty string and assembly counts from the tower type, and grounding, signs and numbers">Fill in from tower type</button>
        <button className="btn" onClick={() => setRules(true)}>Rules</button>
        <button className="btn" disabled={busy} onClick={async () => { setBusy(true); await runExport('xlsx'); setBusy(false); }} title="Tower schedule with these quantities (.xlsx)">{busy ? 'Exporting…' : 'Tower schedule (Excel)'}</button>
      </div>
      <div className="q-body">
        <div className="ls-scroll sl-scroll">
          <table>
            <thead>
              <tr className="q-groups"><th className="ls-name sl-name" /><th colSpan={5} />{groups.map((g, i) => <th key={i} colSpan={g.n}>{g.name}</th>)}</tr>
              <tr>
                <th className="ls-name sl-name">Structure</th><th className="r">Station</th><th className="r">Next span (m)</th><th className="r">Wind span (m)</th><th className="r">Line angle</th><th>Tower type</th>
                {QTY_COLUMNS.map((c) => <th key={c.key} title={c.span ? `${c.label}, in the next span` : c.label}>{c.head}{c.span ? ', next span' : ''}</th>)}
              </tr>
            </thead>
            <tbody onKeyDown={rowKeys}>
              {t.rows.map((r, i) => structures[r.id] && !(i > 0 && line.route.indexOf(r.id) < i) && (
                <QtyRow key={r.id} st={structures[r.id]} r={r} i={i} inner={i > 0 && i < t.rows.length - 1} on={r.id === on}
                  spanOff={r.span == null || owners.get(r.id) !== at} onHw={onHw} onType={onType} />
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" className="ls-name sl-name">Total</th><td /><td className="r">{metres(t.length)}</td><td /><td /><td>{t.towers} tower{s(t.towers)}</td>
                {QTY_COLUMNS.map((c) => <td key={c.key} className="r">{whole(t.totals[c.key])}</td>)}
              </tr>
            </tfoot>
          </table>
        </div>
        {above.length > 0 && (
          <p className="q-above" role="status"><b>Line angle above the limit of the tower type:</b> {above.map((r) => `${tagOf(r.id)}, ${r.type} at ${r.angle!.toFixed(1)}° (limit ${r.aboveMax}°)`).join('; ')}. These towers need a different type or a check of their design.</p>
        )}
        {/* below the table, so a new note does not move the rows being typed in */}
        {notes.length > 0 && <ul className="q-notes" role="status">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        <Results t={t} line={line.first} own={own?.insulators} curve={curve} />
        <p className="muted small">Values in grey are worked out; type over one to replace it. Up, down and Enter move between rows. Quantities are for planning: check them before ordering.</p>
      </div>
      {rules && <RulesDialog onClose={() => setRules(false)} />}
    </div>
  );
}
