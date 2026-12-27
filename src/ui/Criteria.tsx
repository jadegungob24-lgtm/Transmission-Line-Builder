import { useEffect, useMemo, useRef, useState } from 'react';
import { BY_CIRCUITS, GAP_FROM, standardGap, StandardId, STANDARDS } from '../catalog/clearances';
import { groundClearance, VoltageId, VOLTAGES } from '../catalog/voltages';
import { BasisState, CriterionId, PA_PER_KG } from '../core/criteria';
import { byStandard, LAND_USE_LABEL, LAND_USES, LineDesign, LoadCase, WireConstants } from '../core/lineDesign';
import { useStore } from '../core/store';
import { DEFAULT_SURVEY_GAP } from '../core/surveyGround';
import { BASIS_MAX, BasisDraft, basisDraft, cannotConfirm, CaseDraft, criteriaDraft, criteriaInUse, groundVoltages, MAX_CASES, newCase, readCriteriaDraft, USE_LABEL, withStandard } from './criteriaDraft';
import type { IconName } from './iconData';
import { Icon } from './Icons';
import { setLayout, useLayout } from './layout';
import { Modal } from './Modal';
import { readNum } from './readNum';
import { TowerErrors } from './towerDraft';
import { rowKeys, TowerTypes } from './TowerTypes';
import { WireTable } from './WireTable';
import './lineSettings.css';
import './criteria.css';

// Every value of the whole project that the checks use, on one page: the value, where it comes
// from and whether it was confirmed. Nothing is changed until Save.

const STATE: Record<BasisState, { label: string; icon: IconName }> = {
  confirmed: { label: 'Confirmed', icon: 'done' },
  changed: { label: 'Changed since it was confirmed', icon: 'warning' },
  assumed: { label: 'Assumed', icon: 'missing' },
};
const BASIS_FIELDS: { key: keyof typeof BASIS_MAX; label: string }[] = [
  { key: 'source', label: 'Source' }, { key: 'edition', label: 'Edition' }, { key: 'clause', label: 'Clause or page' }, { key: 'by', label: 'Set or confirmed by' },
];
const USES: LoadCase[] = ['hot', 'everyday', 'cold', 'wind'];
const CROSSED = [...Object.values(VOLTAGES).map((q) => ({ label: q.label, wire: q.kv as number | 'gw' | 'comm' })), { label: 'Shield wire or OPGW', wire: 'gw' as const }, { label: 'Communication line', wire: 'comm' as const }];

/** The clearances a standard gives for one voltage: shown, not typed. */
function StandardFields({ v, standard, circuits, onCircuits }: { v: VoltageId; standard: StandardId; circuits: 1 | 2; onCircuits: (n: 1 | 2) => void }) {
  const d = { standard, wires: circuits === 1 ? { [v]: { circuits } } : {} } as unknown as LineDesign;
  const rows = [null, ...LAND_USES.filter((u) => u !== 'other')].map((u) => ({ label: u ? LAND_USE_LABEL[u] : 'Unmarked ground', ...byStandard(d, v, u)! }));
  return (
    <fieldset className="ls-volt">
      <legend>{VOLTAGES[v].label}</legend>
      <dl className="ls-std">
        {rows.map((r) => <div key={r.label}><dt>{r.label}</dt><dd>{r.m.toFixed(2)}{r.by !== standard && <span className="muted"> {GAP_FROM[r.by]}</span>}</dd></div>)}
      </dl>
      {standard === 'ngcp' && BY_CIRCUITS.includes(VOLTAGES[v].kv) && (
        <label className="ls-line">
          <span>Circuits on the towers, {VOLTAGES[v].label}</span>
          <select value={circuits} onChange={(e) => onCircuits(e.target.value === '1' ? 1 : 2)}><option value={1}>One</option><option value={2}>Two</option></select>
        </label>
      )}
    </fieldset>
  );
}

export function Criteria() {
  const design = useStore((s) => s.design);
  const spans = useStore((s) => s.spans);
  const browserGap = useStore((s) => s.env.rowMinCenterM);
  const tables = useLayout((s) => s.clearances);
  const lines = useMemo(() => [...new Set(Object.values(spans).map((s) => s.voltage))], [spans]);
  const [d, setD] = useState(() => criteriaDraft(design, lines));
  const [tried, setTried] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  /** What takes the focus after a row was added, moved or removed. */
  const focusOn = useRef<string[]>([]);
  const { next, errors, changed, states } = useMemo(() => readCriteriaDraft(design, d, lines), [design, d, lines]);
  const wrong = Object.keys(errors).length > 0;
  const groups = criteriaInUse(next, lines);
  const count = (at: 'now' | 'next') => groups.filter((id) => states[id]?.[at] === 'confirmed').length;

  useEffect(() => { if (tried) box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [tried]);
  useEffect(() => {
    for (const q of focusOn.current) {
      const el = box.current?.querySelector<HTMLElement>(q);
      if (el) { el.focus(); break; }
    }
    focusOn.current = [];
  }, [d.cases]);
  // back from the clearance tables: on to the button that opened them
  const wasTables = useRef(false);
  useEffect(() => {
    if (!tables && wasTables.current) box.current?.querySelector<HTMLElement>('[data-tables]')?.focus();
    wasTables.current = tables;
  }, [tables]);

  const close = () => setLayout({ dialog: null });
  const save = () => {
    if (wrong) return setTried((n) => n + 1);
    if (changed) useStore.getState().setDesign(next);
    close();
  };
  // Esc or a click outside must not throw typed values away unasked
  const leave = () => { if (!changed || confirm('Close without saving the changes?')) close(); };

  // the tables take the place of this window; what is typed waits here
  if (tables) return null;

  const bad = (key: string) => (tried ? errors[key] : undefined);
  const setBasis = (id: CriterionId, p: Partial<BasisDraft>) => setD({ ...d, basis: { ...d.basis, [id]: { ...basisDraft(design, id, d), ...p } } });
  const std = d.standard;
  const toTables = <button className="btn" data-tables onClick={() => setLayout({ clearances: true })}><Icon name="clearanceTables" /> Clearance tables</button>;

  /** One group: its values, where they come from, and whether they were confirmed. */
  const group = (id: CriterionId, icon: IconName, title: string, values: React.ReactNode) => {
    const b = basisDraft(design, id, d);
    const { now, next: will } = states[id] ?? { now: 'assumed', next: 'assumed' };
    const why = cannotConfirm(next, id, lines);
    const fromStandard = !!std && (id === 'clearance' || id === 'crossings');
    const confirming = b.ok === 'confirm';
    const main = b.ok !== 'keep' ? 'Undo' : will === 'confirmed' ? 'Mark as assumed' : 'Confirm';
    const none = (id === 'objectGap' && next.objectGap == null) || (id === 'rowGap' && next.rowGap == null);
    const invalid = Object.keys(errors).some((e) => e === id || (e.startsWith(`${id}.`) && e !== `${id}.confirm`));
    const press = () => setBasis(id, { ok: b.ok !== 'keep' ? 'keep' : will === 'confirmed' ? 'clear' : 'confirm' });
    return (
      <section className="cr-group" key={id} data-group={id} aria-label={title}>
        <div className="cr-head">
          <h4><Icon name={icon} /> {title}</h4>
          <span className={`cr-state ${will}`}><Icon name={STATE[will].icon} /> {STATE[will].label}</span>
        </div>
        {values}
        <div className="cr-basis">
          {BASIS_FIELDS.map(({ key, label }) => {
            const fixed = key === 'source' ? (fromStandard ? STANDARDS[std!].label : null) : key === 'by' && confirming && d.name.trim() ? d.name.trim() : null;
            return (
              <label key={key}>
                <span className="muted">{label}</span>
                <input
                  value={fixed ?? b[key]} readOnly={fixed != null} maxLength={BASIS_MAX[key]} placeholder="Not entered" aria-label={`${label}, ${title}`}
                  onChange={(e) => setBasis(id, { [key]: e.target.value })}
                />
              </label>
            );
          })}
        </div>
        <div className="info-actions cr-actions">
          <button onClick={press} disabled={main === 'Confirm' && (!!why || invalid)} aria-label={`${main}, ${title}`}>{main === 'Confirm' && none ? 'Confirm none' : main}</button>
          {b.ok === 'keep' && will === 'changed' && <button onClick={() => setBasis(id, { ok: 'clear' })} aria-label={`Mark as assumed, ${title}`}>Mark as assumed</button>}
          <span className="small" role="status">
            {will !== now
              ? <span className={will === 'changed' ? 'ls-warn' : 'muted'}>{will === 'changed' ? 'These values were confirmed. Saving marks them as changed, unless you confirm them again.' : `Takes effect when you save. Now: ${STATE[now].label.toLowerCase()}.`}</span>
              : main === 'Confirm' && why && <span className="muted">{why}.</span>}
            {bad(`${id}.confirm`) && <span className="bad"> {bad(`${id}.confirm`)}.</span>}
          </span>
        </div>
        {will === 'confirmed' && b.ok === 'keep' && why && <p className="ls-warn small">Confirmed before, but not complete now. {why}.</p>}
      </section>
    );
  };

  /** A single number with its unit in words. */
  const number = (key: 'objectGap' | 'surveyGap' | 'rowGap', label: string, unit: string, placeholder: string) => (
    <label className="ls-line">
      <span>{label}</span>
      <input inputMode="decimal" maxLength={12} placeholder={placeholder} value={d[key]} aria-invalid={!!bad(key)} onChange={(e) => setD({ ...d, [key]: e.target.value })} />
      <span>{unit}</span>
      {bad(key) && <span className="bad">{bad(key)}</span>}
    </label>
  );
  const list = (rows: { label: string; value: React.ReactNode }[]) => (
    <dl className="ls-std">{rows.map((r) => <div key={r.label}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}</dl>
  );

  const volts = groundVoltages(design, lines);
  const crossVolts = lines.length ? volts.filter((v) => lines.includes(v)) : volts;
  const setCases = (cases: CaseDraft[], ...focus: string[]) => { focusOn.current = focus; setD({ ...d, cases }); };
  const edit = (id: string, p: Partial<CaseDraft>) => setCases(d.cases.map((c) => (c.id === id ? { ...c, ...p } : c)));
  const moveCase = (i: number, by: 1 | -1) => {
    const cases = [...d.cases];
    [cases[i], cases[i + by]] = [cases[i + by], cases[i]];
    const row = `[data-case="${d.cases[i].id}"]`;
    setCases(cases, `${row} [data-move="${by}"]:not(:disabled)`, `${row} [data-move="${-by}"]:not(:disabled)`);
  };
  const addCase = () => { const c = newCase(d.cases); setCases([...d.cases, c], `[data-case="${c.id}"] input`); };

  const clearance = (
    <>
      <label className="ls-line">
        <span>Clearances for this project</span>
        <select value={std ?? 'own'} onChange={(e) => setD(withStandard(design, d, e.target.value === 'own' ? undefined : (e.target.value as StandardId)))}>
          <option value="own">My own values</option>
          {(Object.keys(STANDARDS) as StandardId[]).map((k) => <option key={k} value={k}>{STANDARDS[k].label}</option>)}
        </select>
        {toTables}
      </label>
      {std ? (
        <>
          <p className="muted small">
            Used for every line in this project, in metres. A stretch with a clearance of its own keeps it. Your own values are kept, and come back when you choose them again.
            {std === 'ngcp' && ' Marked PEC: NGCP gives no value, or a lower one. The NGCP heights depend on the circuits on the towers.'}
          </p>
          {volts.map((v) => (
            <StandardFields
              key={v} v={v} standard={std} circuits={d.single.includes(v) ? 1 : 2}
              onCircuits={(n) => setD({ ...d, single: n === 1 ? [...d.single, v] : d.single.filter((q) => q !== v) })}
            />
          ))}
        </>
      ) : (
        <>
          <p className="muted small">
            Ground clearance to keep below the lowest conductor, checked hot. Empty = the value shown. General is for ground without a marked land use; the others are for the stretches marked with one.
            NGCP asks new lines to follow its own standard; PEC is the code minimum.
          </p>
          {volts.map((v) => {
            const general = readNum(d.ground[v] ?? '', 0.1, 50) ?? groundClearance(VOLTAGES[v].kv);
            const field = (key: string, label: string, value: string, hint: number, put: (t: string) => void) => (
              <label key={key}>
                <span className="muted">{label} (m)</span>
                <input inputMode="decimal" maxLength={12} placeholder={String(hint)} value={value} aria-invalid={!!bad(key)} aria-label={`${label}, ${VOLTAGES[v].label} (m)`} onChange={(e) => put(e.target.value)} />
                {bad(key) && <span className="bad">{bad(key)}</span>}
              </label>
            );
            return (
              <fieldset key={v} className="ls-fields">
                <legend>{VOLTAGES[v].label}</legend>
                {field(`clearance.${v}`, 'General', d.ground[v] ?? '', groundClearance(VOLTAGES[v].kv), (t) => setD({ ...d, ground: { ...d.ground, [v]: t } }))}
                {LAND_USES.map((u) => field(`clearance.${v}.${u}`, LAND_USE_LABEL[u], d.uses[v]?.[u] ?? '', general, (t) => setD({ ...d, uses: { ...d.uses, [v]: { ...d.uses[v]!, [u]: t } } })))}
              </fieldset>
            );
          })}
          {volts.length === 0 && <p className="small">No lines yet. A voltage appears here once a line uses it.</p>}
        </>
      )}
    </>
  );

  const crossings = std ? (
    <>
      <p className="muted small">
        Vertical gap from the {STANDARDS[std].label} (m), by the voltages of both lines. A crossing with a minimum of its own keeps it.
        {std === 'ngcp' && ' NGCP formula: worked out the way its table is, for a voltage it leaves out. PEC: NGCP gives no value.'}
      </p>
      {crossVolts.map((v) => (
        <div key={v}>
          <b className="small">{VOLTAGES[v].label} conductors to</b>
          {list(CROSSED.map((c) => {
            const { m, by } = standardGap(std, VOLTAGES[v].kv, c.wire);
            return { label: c.label, value: <>{m.toFixed(2)}{by !== std && <span className="muted"> {GAP_FROM[by]}</span>}</> };
          }))}
        </div>
      ))}
    </>
  ) : (
    <>
      <p className="muted small">Vertical gap to keep to a crossing line of each voltage, in the whole project. Empty or 0 = no minimum.</p>
      <div className="ls-fields">
        {Object.keys(d.cross).sort((a, b) => Number(a) - Number(b)).map((kv) => (
          <label key={kv}>
            <span className="muted">{kv} kV (m)</span>
            <input
              inputMode="decimal" maxLength={12} placeholder="None" value={d.cross[kv]} aria-invalid={!!bad(`crossings.${kv}`)}
              aria-label={`Gap to a crossing line of ${kv} kV (m)`} onChange={(e) => setD({ ...d, cross: { ...d.cross, [kv]: e.target.value } })}
            />
            {bad(`crossings.${kv}`) && <span className="bad">{bad(`crossings.${kv}`)}</span>}
          </label>
        ))}
      </div>
    </>
  );

  const cases = (
    <>
      <p className="muted small">
        A temperature that is not entered is not used. The Sag from tension window can take these values.
        Changing them here does not change sag constants that are already entered. Ice is not included, as it is not a usual case in the Philippines.
      </p>
      {d.cases.length > 0 && (
        <div className="ls-scroll">
          <table>
            <thead>
              <tr><th>Name</th><th>Temperature (°C)</th><th>Wind (kg/m²)</th><th className="r">Wind (Pa)</th><th>Wire</th><th>Used for</th><th aria-label="Order and remove" /></tr>
            </thead>
            <tbody onKeyDown={rowKeys}>
              {d.cases.map((c, i) => {
                const name = c.name.trim() || `row ${i + 1}`;
                const wind = readNum(c.wind, 0, 1000);
                const input = (key: 'name' | 'temp' | 'wind', col: number, label: string) => (
                  <input
                    data-row={i} data-col={col} className={key === 'name' ? 'wide' : undefined} inputMode={key === 'name' ? 'text' : 'decimal'} maxLength={key === 'name' ? 60 : 12}
                    placeholder={key === 'name' ? undefined : key === 'wind' ? 'None' : 'Not entered'} value={c[key]} aria-label={`${label}, ${name}`} aria-invalid={!!bad(`cases.${i}.${key}`)}
                    onChange={(e) => edit(c.id, { [key]: e.target.value })}
                  />
                );
                const found = (['name', 'temp', 'wind', 'use'] as const).flatMap((k) => bad(`cases.${i}.${k}`) ?? []);
                return [
                  <tr key={c.id} data-case={c.id}>
                    <td>{input('name', 0, 'Name')}</td>
                    <td>{input('temp', 1, 'Temperature (°C)')}</td>
                    <td>{input('wind', 2, 'Wind (kg/m²)')}</td>
                    <td className="r muted">{wind != null ? (wind * PA_PER_KG).toFixed(1) : '–'}</td>
                    <td>
                      <select value={c.state} aria-label={`Wire, ${name}`} onChange={(e) => edit(c.id, { state: e.target.value as CaseDraft['state'] })}>
                        <option value="initial">Initial, before stretch</option>
                        <option value="final">Final, after stretch</option>
                      </select>
                    </td>
                    <td>
                      <select value={c.use} aria-label={`Used for, ${name}`} aria-invalid={!!bad(`cases.${i}.use`)} onChange={(e) => edit(c.id, { use: e.target.value as CaseDraft['use'] })}>
                        {USES.map((u) => <option key={u} value={u}>{USE_LABEL[u]}</option>)}
                        <option value="">Only listed</option>
                      </select>
                    </td>
                    <td className="cr-tools">
                      <button className="proj-icon" data-move={-1} disabled={i === 0} onClick={() => moveCase(i, -1)} title="Move up" aria-label={`Move ${name} up`}><Icon name="chevron" turn="up" /></button>
                      <button className="proj-icon" data-move={1} disabled={i === d.cases.length - 1} onClick={() => moveCase(i, 1)} title="Move down" aria-label={`Move ${name} down`}><Icon name="chevron" turn="down" /></button>
                      <button className="proj-icon danger" onClick={() => setCases(d.cases.filter((q) => q.id !== c.id), '[data-add-case]')} title="Remove" aria-label={`Remove ${name}`}><Icon name="close" /></button>
                    </td>
                  </tr>,
                  found.length > 0 && <tr key={`${c.id}-err`}><td colSpan={7} className="ls-err bad">{found.join(' · ')}</td></tr>,
                ];
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="info-actions cr-actions"><button data-add-case onClick={addCase} disabled={d.cases.length >= MAX_CASES}>Add weather case</button></div>
    </>
  );

  const constants = (v: VoltageId) => (
    <>
      <p className="muted small">
        H/w at each temperature, from the sag-tension design, for every line of this voltage. Empty = the value shown. Without a hot constant the line is drawn at everyday sag and its hot clearance is not evaluated;
        without a cold or wind constant, that condition is not checked. The wind constant is the horizontal tension with wind divided by the bare weight of the wire. It is used for weight spans only.
        To work them out from a tension, open Line settings in the Plan and profile view of a {VOLTAGES[v].label} line.
      </p>
      {d.wires[v] && <WireTable v={v} t={d.wires[v]!} error={(k: keyof WireConstants) => bad(`wires:${v}.${k}`)} onChange={(t) => setD({ ...d, wires: { ...d.wires, [v]: t } })} />}
    </>
  );
  const towerErrors: Record<number, TowerErrors> = {};
  if (tried) for (const [k, text] of Object.entries(errors)) { const at = /^towers\.(\d+)\.(\w+)$/.exec(k); if (at) (towerErrors[Number(at[1])] ??= {})[at[2] as keyof TowerErrors] = text; }
  const q = design.takeoff;

  return (
    <Modal label="Design criteria" className="line-settings criteria" onClose={leave}>
      <div className="info-head"><b>Design criteria</b><button className="x" onClick={leave} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <div className="ls-body" ref={box}>
        <p className="muted small">The values of the whole project that the checks use. A value is assumed until someone confirms it. A confirmed value that is changed later has to be confirmed again.</p>
        <div className="cr-top">
          <b role="status">{count('now')} of {groups.length} confirmed{count('next') !== count('now') && `, ${count('next')} after saving`}</b>
          <label className="ls-line">
            <span>Name to confirm with</span>
            <input className="cr-name" maxLength={BASIS_MAX.by} value={d.name} aria-invalid={!!errors.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
            {errors.name && <span className="bad" role="alert">{errors.name}</span>}
          </label>
        </div>
        {group('clearance', 'clearance', 'Ground clearance', clearance)}
        {group('crossings', 'crossing', 'Minimum gap to crossing lines', crossings)}
        {group('objectGap', 'landUse', 'Trees and buildings', number('objectGap', 'Smallest gap below the conductors', 'm. Empty = not checked', 'None'))}
        {group('surveyGap', 'survey', 'Surveyed ground', number('surveyGap', 'Join surveyed ground levels up to', 'm apart', String(DEFAULT_SURVEY_GAP)))}
        {group('rowGap', 'row', 'Distance to other lines', (
          <>
            {number('rowGap', 'Smallest distance from another line\'s centerline to a tower centre', 'm. 0 = half the right-of-way of the other line', String(browserGap))}
            {!d.rowGap.trim() && (
              <p className="muted small">
                Not set for this project. The setting of this browser is used: {browserGap > 0 ? `${browserGap} m` : '0, half the right-of-way of the other line'}. Another computer can have another one.
              </p>
            )}
          </>
        ))}
        {group('cases', 'windSpan', 'Weather cases', cases)}
        {group('towers', 'suspension', 'Tower types', <TowerTypes rows={d.towers} errors={towerErrors} weightAt={d.weightAt} onRows={(towers) => setD({ ...d, towers })} onWeightAt={(weightAt) => setD({ ...d, weightAt })} />)}
        {groups.flatMap((id) => (id.startsWith('wires:') ? group(id, 'sag', `Sag constants, ${VOLTAGES[id.slice(6) as VoltageId].label}`, constants(id.slice(6) as VoltageId)) : []))}
        {q && group('quantities', 'quantities', 'Quantity rules', (
          <>
            <p className="muted small">The main rules. All of them are shown and changed in Quantities, Rules.</p>
            {list([
              { label: 'Phase positions', value: q.phases }, { label: 'Wires per phase', value: q.bundle }, { label: 'Added for sag, conductor', value: `${q.extraPct} %` },
              { label: 'Added for sag, OPGW', value: `${q.gwExtraPct} %` }, { label: 'Conductor per reel', value: `${q.jointEvery} m` }, { label: 'Suspension towers in a row, at most', value: q.maxSuspension },
            ])}
          </>
        ))}
      </div>
      <div className="info-actions imp-actions">
        {tried > 0 && wrong && <span className="bad small" role="alert">Correct the marked values to save</span>}
        <button className="primary" onClick={save}>Save</button>
        <button onClick={close}>Cancel</button>
      </div>
    </Modal>
  );
}
