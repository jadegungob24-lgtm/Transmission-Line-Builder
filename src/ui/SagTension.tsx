import { useEffect, useMemo, useRef, useState } from 'react';
import { VoltageId, VOLTAGES } from '../catalog/voltages';
import { chosenWire } from '../core/criteria';
import type { WireConstants } from '../core/lineDesign';
import { GRAVITY, readSagDesign, RefBy, SagCase, SagDesign, sagTable } from '../core/sagTension';
import { useStore } from '../core/store';
import { differentNumbers, sameWire } from '../core/wires';
import type { Profile } from '../network/profile';
import { hasOwn, lineSections, usableConstants } from '../network/sections';
import { Modal } from './Modal';
import { sagDraft, CaseKey, readExpansion, readSag, SagDraft, takeCases, takeWire, typedNumbers, whyImpossible, WireDraft, WireId, WireKey } from './sagDraft';
import './lineSettings.css';
import './sagTension.css';
import './wireLibrary.css';
import { Icon } from './Icons';

// Works the catenary constants out from wire data and one known tension. What is typed
// is kept by the Line settings window, which also saves the result: this window only
// hands it over.

/** What the window hands to Line settings. */
export interface SagUse {
  design: SagDesign;
  /** One set for the line. */
  line?: WireConstants;
  /** By section: the constants of each span. */
  spans?: Record<string, WireConstants>;
}

const WIRE_NAME: Record<WireId, string> = { cond: 'Conductor', gw: 'OPGW' };
const WIRE_COLS: { key: WireKey; label: string; hint?: string }[] = [
  { key: 'area', label: 'Area (mm²)' }, { key: 'dia', label: 'Diameter (mm)' }, { key: 'weight', label: 'Weight (kg/m)' },
  { key: 'modulus', label: 'Modulus (kg/mm²)' }, { key: 'expansion', label: 'Expansion (per °C)', hint: 'e.g. 1e-5 or 10' }, { key: 'strength', label: 'Rated strength (kg)' },
];
const REF_LABEL: Record<RefBy, string> = { N: 'Horizontal tension (N)', kg: 'Horizontal tension (kg)', pct: '% of rated strength', C: 'Constant H/w (m)' };
const CASES: { key: CaseKey; label: string; title?: string }[] = [
  { key: 'span', label: 'Basic span (m)', title: 'Ruling span the known tension belongs to' },
  { key: 'refT', label: 'Known tension at (°C)', title: 'Temperature of the known tension, without wind' },
  { key: 'hotT', label: 'Hot (°C)' }, { key: 'everydayT', label: 'Everyday (°C)' }, { key: 'coldT', label: 'Cold (°C)' },
  { key: 'wind', label: 'Wind pressure (kg/m²)', title: 'Pressure on the wires, already reduced by any span factor. 0 = no wind' },
  { key: 'windT', label: 'Wind at (°C)', title: 'Temperature of the wind case' },
  { key: 'creep', label: 'Permanent stretch (°C)', title: 'Added to the hot and everyday temperatures. 0 = none' },
];
const CASE_LABEL: Record<SagCase, string> = { hot: 'Hot', everyday: 'Everyday', cold: 'Cold', wind: 'Wind' };
const whole = (n: number) => Math.round(n).toLocaleString('en-US');
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function Results({ id, d }: { id: WireId; d: SagDesign | null }) {
  const force = d?.cond.refBy === 'N' ? GRAVITY : 1;
  const unit = force === 1 ? 'kgf' : 'N';
  const rows = useMemo(() => d && sagTable(d, d.cond), [d]);
  if (!d) return <p className="muted small">{WIRE_NAME[id]}: the results show here once its data, the known tension and the conditions are filled in.</p>;
  if (!rows || !usableConstants(d)) return <p className="bad small" role="status">{WIRE_NAME[id]}: {whyImpossible(d.cond, d.span)}</p>;
  return (
    <>
      <div className="ls-scroll">
        <table className="st-table">
          <caption>{WIRE_NAME[id]}{d.cond.name ? `, ${d.cond.name}` : ''}</caption>
          <thead>
            <tr>
              <th scope="col" className="ls-name">Case</th>
              <th scope="col" className="r">Temp. (°C)</th>
              <th scope="col" className="r">Horizontal ({unit})</th>
              <th scope="col" className="r">Largest ({unit})</th>
              <th scope="col" className="r">% of strength</th>
              <th scope="col" className="r">Constant (m)</th>
              <th scope="col" className="r">Sag (m)</th>
              {d.cond.core && <th scope="col">Load sharing</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.at}>
                <th scope="row" className="ls-name">{CASE_LABEL[r.at]}</th>
                <td className="r">{r.temp}</td>
                <td className="r">{whole(r.H * force)}</td>
                <td className="r">{whole(r.max * force)}</td>
                <td className={r.pct > 100 ? 'r bad' : 'r'}>{r.pct.toFixed(1)}</td>
                <td className="r">{r.C.toFixed(1)}</td>
                <td className="r">{r.sag.toFixed(2)}</td>
                {d.cond.core && <td>{r.coreOnly ? 'Core only' : 'Both layers'}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.some((r) => r.pct > 100) && <p className="ls-warn small" role="status">{WIRE_NAME[id]}: the largest tension is more than the rated strength.</p>}
    </>
  );
}

export function SagTension({ v, profile, draft, onDraft, onUse, onBack }: {
  v: VoltageId; profile: Profile; draft: SagDraft; onDraft: (d: SagDraft) => void; onUse: (u: SagUse) => void; onBack: () => void;
}) {
  const [records, setRecords] = useState<SagDesign[]>([]);
  const [index, setIndex] = useState(0);
  const [issue, setIssue] = useState('');
  async function load(file: File) {
    setRecords([]);
    setIssue('');
    setIndex(0);
    try {
      if (file.size > 1000000) throw Error();
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data) || !data.length) throw Error();
      setRecords(data.map(item => {
        const record = readSagDesign(item);
        if (!record?.cond.core || record.gw || !usableConstants(record)) throw Error();
        return record;
      }));
    } catch { setIssue('Choose a valid STACIR conductor JSON array under 1 MB.'); }
  }
  const allSpans = useStore((s) => s.spans);
  const design = useStore((s) => s.design);
  const box = useRef<HTMLDivElement>(null);
  const [casesNote, setCasesNote] = useState('');
  /** The wire last taken from the library, by id. */
  const [taken, setTaken] = useState<Partial<Record<WireId, string>>>({});
  const [by, setBy] = useState<'line' | 'section'>('line');
  const [replace, setReplace] = useState(false);
  /** Fields left once: a mistake is not pointed out while it is still being typed. */
  const [left, setLeft] = useState<Record<string, true>>({});
  const [tried, setTried] = useState(0);

  const read = useMemo(() => readSag(draft), [draft]);
  const d = read.design;
  const line = useMemo(() => d && usableConstants(d), [d]);
  const sections = useMemo(() => lineSections(profile, v).map((s) => ({ ...s, set: d && usableConstants(d, s.ruling) })), [profile, v, d]);
  const own = sections.flatMap((s) => s.spans).filter((id) => hasOwn(allSpans[id], draft.withGw)).length;
  const ownAll = Object.values(allSpans).filter((s) => s.voltage === v && hasOwn(s, draft.withGw)).length;
  const label = VOLTAGES[v].label;
  /** Why the first section that is not possible fails, and through which wire. */
  const whyNot = () => {
    const s = d && sections.find((q) => !q.set);
    if (!s) return null;
    const id: WireId = usableConstants({ ...d, gw: undefined }, s.ruling) ? 'gw' : 'cond';
    return `${s.from} to ${s.to}, ${WIRE_NAME[id]}: ${whyImpossible(d[id]!, s.ruling)}`;
  };

  const stop = !d ? 'Fill in or correct the marked fields'
    : by === 'line' ? (line ? '' : 'These values are not possible')
      : sections.some((s) => !s.set) ? 'Some sections are not possible with these values'
        : own > 0 && !replace ? 'Tick the box to replace the constants of those spans' : '';

  useEffect(() => { if (tried) box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [tried]);

  const use = () => {
    if (stop || !d) return setTried((n) => n + 1);
    if (by === 'line') onUse({ design: d, line: line! });
    // worked out without wind: a wind constant from before belongs to another tension
    else onUse({ design: d, spans: Object.fromEntries(sections.flatMap((s) => s.spans.map((id) => [id, { windC: undefined, ...(draft.withGw ? { windGwC: undefined } : {}), ...s.set! }]))) });
  };

  const error = (id: string, text: string) => (tried || (left[id] && text.trim()) ? read.errors[id] : undefined);
  const input = (id: string, text: string, onText: (s: string) => void, hint?: string) => (
    <input
      inputMode="decimal" maxLength={14} value={text} placeholder={hint} aria-invalid={!!error(id, text)}
      onChange={(e) => onText(e.target.value)} onBlur={() => setLeft((l) => (l[id] ? l : { ...l, [id]: true }))}
    />
  );
  const caseField = ({ key, label: name, title }: (typeof CASES)[number]) => (
    <label key={key} title={title}>
      <span className="muted">{name}</span>
      {input(key, draft.cases[key], (s) => onDraft({ ...draft, cases: { ...draft.cases, [key]: s } }))}
      {error(key, draft.cases[key]) && <span className="bad">{error(key, draft.cases[key])}</span>}
    </label>
  );
  const wireFields = (id: WireId) => {
    const w = draft[id];
    const put = (p: Partial<WireDraft>) => onDraft({ ...draft, [id]: { ...w, ...p } });
    const expansion = readExpansion(w.expansion);
    const inLibrary = design.library?.filter((q) => q.kind === id) ?? [];
    const typed = typedNumbers(w);
    const last = inLibrary.find((q) => q.id === taken[id]);
    const chosen = chosenWire(design, v, id);
    const other = chosen ? differentNumbers(typed, chosen).map((k) => WIRE_COLS.find((c) => c.key === k)!.label.replace(/ \(.*\)$/, '').toLowerCase()) : [];
    return (
      <fieldset className="ls-fields">
        <legend>{WIRE_NAME[id]}</legend>
        <label className="st-take">
          <span className="muted">Take from the wire library</span>
          <select
            value={last && last.name === w.name && sameWire(last, typed) ? last.id : ''} disabled={!inLibrary.length}
            onChange={(e) => {
              const from = inLibrary.find((q) => q.id === e.target.value);
              if (!from) return;
              setTaken({ ...taken, [id]: from.id });
              onDraft({ ...draft, [id]: takeWire(w, from) });
            }}
          >
            <option value="">{inLibrary.length ? 'Choose a wire' : `No ${id === 'gw' ? 'OPGW' : 'conductor'} in the library yet`}</option>
            {inLibrary.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}
          </select>
        </label>
        {(other.length > 0 || (w.core && last)) && (
          <div className="st-note" role="status">
            {other.length > 0 && <p className="ls-warn small">Not the data of {chosen!.name}, the wire chosen for {label} in the wire library. Different: {other.join(', ')}.</p>}
            {w.core && last && <p className="ls-warn small">The wire library has no core data. Check that the core values below belong to this wire.</p>}
          </div>
        )}
        <label>
          <span className="muted">Name (optional)</span>
          <input className="st-text" maxLength={40} value={w.name} onChange={(e) => put({ name: e.target.value })} />
        </label>
        {WIRE_COLS.map((c) => (
          <label key={c.key}>
            <span className="muted">{c.label}</span>
            {input(`${id}.${c.key}`, w[c.key], (s) => put({ [c.key]: s }), c.hint)}
            {c.key === 'expansion' && expansion != null && <span className="muted">= {+(expansion * 1e6).toFixed(4)} × 10⁻⁶ per °C</span>}
            {error(`${id}.${c.key}`, w[c.key]) && <span className="bad">{error(`${id}.${c.key}`, w[c.key])}</span>}
          </label>
        ))}
        <label>
          <span className="muted">Known tension given as</span>
          <select value={w.refBy} onChange={(e) => put({ refBy: e.target.value as RefBy })}>
            {(Object.keys(REF_LABEL) as RefBy[]).map((k) => <option key={k} value={k}>{REF_LABEL[k]}</option>)}
          </select>
        </label>
        <label>
          <span className="muted">{REF_LABEL[w.refBy]}</span>
          {input(`${id}.ref`, w.ref, (s) => put({ ref: s }))}
          {error(`${id}.ref`, w.ref) && <span className="bad">{error(`${id}.ref`, w.ref)}</span>}
        </label>
        {id === 'cond' && <label className="imp-check" style={{gridColumn:'1 / -1'}}>
          <input type="checkbox" checked={!!w.core} onChange={e => put({core: e.target.checked ? {area:'', modulus:'', expansion:'', coreN:''} : undefined})}/>
          Experimental STACIR/AW two-layer model
        </label>}
        {w.core && <>
          <p className="muted small" style={{gridColumn:'1 / -1'}}>Use total area and composite properties above. Enter the core share at the same no-wind reference with both layers in tension. Use 15 to 230 C and zero extra stretch.</p>
          {([['area','Core area (mm²)'],['modulus','Core modulus (kgf/mm²)'],['expansion','Core expansion (per °C)'],['coreN','Core horizontal tension (N)']] as const).map(([key,title]) => {
            const field = 'cond.core.' + key;
            const value = w.core![key];
            return <label key={key}><span className="muted">{title}</span>
              {input(field, value, s => put({core:{...w.core!, [key]:s}}))}
              {error(field,value) && <span className="bad">{error(field,value)}</span>}
            </label>;
          })}
        </>}
      </fieldset>
    );
  };
  const fromCases = takeCases(draft.cases, design);
  const three = (c: WireConstants, gw: boolean) => (gw ? [c.gwC, c.hotGwC, c.coldGwC, c.windGwC] : [c.C, c.hotC, c.coldC, c.windC]).filter((n) => n != null);

  return (
    <Modal label={`Sag from tension, ${label}`} className="line-settings sag-tension" onClose={onBack}>
      <div className="info-head"><b>Sag from tension, {label}</b><button className="x" onClick={onBack} title="Back to Line settings (Esc)" aria-label="Back to Line settings"><Icon name="close" /></button></div>
      <div className="ls-body" ref={box}>
        <h4>Wire data</h4>
        <p className="muted small">Take these from the maker's data sheet. The known tension is without wind, at the basic span.</p>
        <details>
          <summary>Load local STACIR references</summary>
          <input aria-label="STACIR JSON" type="file" accept=".json" onChange={e => {
            const file = e.target.files?.[0];
            if (file) void load(file);
            e.target.value = '';
          }}/>
          {issue && <p role="alert">{issue}</p>}
          {!!records.length && <>
            <select aria-label="Reference record" value={index} onChange={e => setIndex(Number(e.target.value))}>
              {records.map((r,i) => <option key={i} value={i}>Record {i+1} - {r.span} m</option>)}
            </select>
            <button type="button" onClick={() => onDraft(sagDraft(records[index]))}>Load into draft</button>
            <p className="small">Replaces wire and condition inputs and switches off OPGW. Record numbers follow file order.</p>
          </>}
        </details>
        {wireFields('cond')}
        <label className="imp-check">
          <input type="checkbox" checked={draft.withGw} onChange={(e) => onDraft({ ...draft, withGw: e.target.checked })} />
          <span>Work out the OPGW too</span>
        </label>
        {draft.withGw && wireFields('gw')}
        <h4>Conditions</h4>
        <div className="ls-tension info-actions">
          <button
            type="button" disabled={!fromCases.filled}
            onClick={() => {
              onDraft({ ...draft, cases: fromCases.cases });
              setCasesNote(fromCases.missing.length ? `Filled in. The weather cases have no ${fromCases.missing.join(', ')}: those fields are as they were.` : 'Filled in from the weather cases.');
            }}
          >Use the weather cases</button>
          <span className="muted small" role="status">{fromCases.filled ? casesNote : 'The weather cases have no values yet. Enter them in Project, Design criteria.'}</span>
        </div>
        <div className="ls-fields">{CASES.map(caseField)}</div>
        <h4>Results at the basic span</h4>
        <Results id="cond" d={read.alone.cond} />
        {draft.withGw && <Results id="gw" d={read.alone.gw} />}
        <p className="muted small">
          The wind case is in the leaning plane of the wire. For weight spans, its tension is divided by the bare weight instead, which gives a larger constant. Permanent stretch counts in the hot and everyday cases.
          {draft.cond.core ? 'Two elastic layers with no aluminium compression.' : 'One elastic material per wire.'} Assumes a level ruling span without creep curves. Check against PLS-CADD before use in a final design.
        </p>
        {draft.cond.core && <p className="ls-warn small" role="status">Screening only. Wind sag may be underestimated and load sharing near the transition is uncertain. Both options below reuse one reference. Do not apply it across sections with different tensions.</p>}
        <h4>Where to use the constants</h4>
        <div role="radiogroup" aria-label="Where to use the constants">
          <label className="imp-check">
            <input type="radio" name="sag-by" checked={by === 'line'} onChange={() => setBy('line')} />
            <span>One set for the line: the constants of {label}, for every line of this voltage in the project</span>
          </label>
          <label className="imp-check">
            <input type="radio" name="sag-by" checked={by === 'section'} onChange={() => setBy('section')} />
            <span>By section: each stretch between strain structures of the line on show gets constants for its own ruling span</span>
          </label>
        </div>
        {by === 'line' && ownAll > 0 && (
          <p className="ls-warn small" role="status">
            {plural(ownAll, 'span')} of {label} {ownAll === 1 ? 'has constants of its own and keeps' : 'have constants of their own and keep'} them.
          </p>
        )}
        {by === 'section' && (
          <>
            <p className="muted small">The known tension is taken as the same in every section, at its own ruling span. Constants are everyday / hot / cold{d && d.wind > 0 ? ' / with wind' : ''}.</p>
            <div className="ls-scroll">
              <table className="st-table">
                <thead>
                  <tr>
                    <th scope="col">From</th>
                    <th scope="col">To</th>
                    <th scope="col" className="r">Spans</th>
                    <th scope="col" className="r">Ruling span (m)</th>
                    <th scope="col" className="r">Conductor (m)</th>
                    {draft.withGw && <th scope="col" className="r">OPGW (m)</th>}
                  </tr>
                </thead>
                <tbody>
                  {sections.map((s) => (
                    <tr key={s.spans[0]}>
                      <td>{s.from}</td>
                      <td>{s.to}</td>
                      <td className="r">{s.spans.length}</td>
                      <td className="r">{s.ruling.toFixed(1)}</td>
                      {(draft.withGw ? [false, true] : [false]).map((gw) => (
                        <td key={String(gw)} className={d && !s.set ? 'r bad' : 'r'}>
                          {s.set ? three(s.set, gw).map((n) => n!.toFixed(1)).join(' / ') : d ? 'Not possible' : '-'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {whyNot() && <p className="bad small" role="status">{whyNot()}</p>}
            {own > 0 && (
              <label className="imp-check">
                <input type="checkbox" checked={replace} aria-invalid={tried > 0 && !!d && !replace} onChange={(e) => setReplace(e.target.checked)} />
                <span>Replace the constants {plural(own, 'span')} of this line already {own === 1 ? 'has' : 'have'} of {own === 1 ? 'its' : 'their'} own</span>
              </label>
            )}
          </>
        )}
      </div>
      <div className="info-actions imp-actions">
        {tried > 0 && stop
          ? <span className="bad small" role="alert">{stop}</span>
          : <span className="muted small">Nothing changes in the project until you press Save in Line settings.</span>}
        <button className="primary" onClick={use}>Use these values</button>
        <button onClick={onBack}>Back</button>
      </div>
    </Modal>
  );
}
