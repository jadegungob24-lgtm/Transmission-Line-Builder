import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BY_CIRCUITS, GAP_FROM, standardGap, StandardId, STANDARDS } from '../catalog/clearances';
import { groundClearance, VoltageId, VOLTAGES } from '../catalog/voltages';
import { byStandard, LoadCase, CONDITION_LABEL, LAND_USE_LABEL, LAND_USES, LandUse, LineDesign, WIRE_KEYS, WireConstants, WireDesign } from '../core/lineDesign';
import { autoTag, MAX_NAME, structureTag, useStore } from '../core/store';
import { DEFAULT_SURVEY_GAP } from '../core/surveyGround';
import type { Structure } from '../core/types';
import { chainage, Profile } from '../network/profile';
import { COLD_NEEDS_CONDUCTOR, constantWarnings } from './constantWarnings';
import { Modal } from './Modal';
import { sagDraft, SagDraft } from './sagDraft';
import { SagTension, SagUse } from './SagTension';
import { DETAIL_FIELDS, detailsDraft, DetailsDraft, DetailsErrors, detailsHints, readDetails, readNum } from './StructureDetails';
import { readTowers, rowKeys, TowerDraft, towerDrafts, TowerTypes } from './TowerTypes';
import './lineSettings.css';
import { Icon } from './Icons';

// The values of a whole line in one window: how its wires hang, the clearances to keep,
// and the design details of every structure. Nothing is changed until Save.

type RowDraft = DetailsDraft & { name: string };
type RowErrors = DetailsErrors & { name?: string };
type WireText = Record<keyof WireConstants | 'clearance' | LandUse, string>;

const COLS: { key: keyof RowDraft; label: string; title: string }[] = [{ key: 'name', label: 'Name', title: 'Name' }, ...DETAIL_FIELDS];
const CONDITIONS: LoadCase[] = ['everyday', 'hot', 'cold', 'wind'];
const LOAD_LABEL: Record<LoadCase, string> = { ...CONDITION_LABEL, wind: 'With wind' };
/** The constants of each wire, in the order of CONDITIONS. */
const WIRE_ROWS: { label: string; keys: (keyof WireConstants)[] }[] = [
  { label: 'Conductor', keys: ['C', 'hotC', 'coldC', 'windC'] },
  { label: 'OPGW', keys: ['gwC', 'hotGwC', 'coldGwC', 'windGwC'] },
];
const CLEARANCES: { key: 'clearance' | LandUse; label: string; title: string }[] = [
  { key: 'clearance', label: 'Clearance line (m)', title: 'Distance of the clearance line below the bottom conductor' },
  ...LAND_USES.map((u) => ({ key: u, label: `${LAND_USE_LABEL[u]} (m)`, title: `Ground clearance over land use: ${LAND_USE_LABEL[u]}` })),
];
const readC = (s: string) => readNum(s, 50, 20000);
const readClearance = (s: string) => readNum(s, 0.1, 50);

const wireText = (w: WireDesign | undefined): WireText => {
  const t = { clearance: String(w?.clearance ?? '') } as WireText;
  for (const k of WIRE_KEYS) t[k] = String(w?.[k] ?? '');
  for (const u of LAND_USES) t[u] = String(w?.uses?.[u] ?? '');
  return t;
};
const crossText = (v: number | undefined) => (v ? String(v) : '');

/** The value used for each field while it is empty; text where none is used. */
function wireHints(v: VoltageId, t: WireText): WireText {
  const show = (n: number) => String(+n.toFixed(2));
  const C = show(readC(t.C) ?? VOLTAGES[v].catenaryC);
  const gwC = show(readC(t.gwC) ?? VOLTAGES[v].catenaryC * 1.2);
  const clearance = show(readClearance(t.clearance) ?? groundClearance(VOLTAGES[v].kv));
  return {
    C: show(VOLTAGES[v].catenaryC), gwC: show(VOLTAGES[v].catenaryC * 1.2), hotC: C, hotGwC: gwC,
    coldC: 'Not set', coldGwC: 'Not set', windC: 'Not set', windGwC: 'Not set',
    clearance: show(groundClearance(VOLTAGES[v].kv)), ...(Object.fromEntries(LAND_USES.map((u) => [u, clearance])) as Record<LandUse, string>),
  };
}

function wireWarnings(v: VoltageId, t: WireText): string[] {
  const num = (k: keyof WireConstants) => readC(t[k]) ?? undefined;
  const C = num('C') ?? VOLTAGES[v].catenaryC;
  return [
    ...constantWarnings('Conductor', C, num('hotC'), num('coldC'), num('windC')),
    ...constantWarnings('OPGW', num('gwC') ?? VOLTAGES[v].catenaryC * 1.2, num('hotGwC'), num('coldGwC'), num('windGwC')),
    ...(num('coldGwC') && !t.coldC.trim() ? [COLD_NEEDS_CONDUCTOR] : []),
  ];
}

/** Constants worked out from a tension, waiting for Save. `before` = the text they replaced in the constants fields. */
interface Waiting extends SagUse { draft: SagDraft; before: Partial<WireText> }

/** The text without the worked-out constants; one changed by hand since then is kept. */
function takeBack(t: WireText, w: Waiting | undefined): WireText {
  const out = { ...t };
  for (const k of WIRE_KEYS) if (w?.before[k] != null && t[k] === String(w.line?.[k] ?? '')) out[k] = w.before[k]!;
  return out;
}

function readLineDesign(now: LineDesign, wires: Record<string, WireText>, cross: Record<string, string>, gap: string, objectGap: string) {
  const next: LineDesign = { ...now, wires: { ...now.wires }, crossMin: { ...now.crossMin } };
  const errors: Record<string, string> = {};
  let changed = false;
  for (const [id, t] of Object.entries(wires)) {
    const v = id as VoltageId;
    const was = wireText(now.wires[v]);
    const w: WireDesign = { ...now.wires[v] };
    for (const k of WIRE_KEYS) {
      if (t[k].trim() === was[k]) continue;
      const n = readC(t[k]);
      if (n === null) errors[`${v}.${k}`] = 'Enter 50 to 20000 m';
      else w[k] = n;
      changed = true;
    }
    for (const { key: k } of CLEARANCES) {
      if (t[k].trim() === was[k]) continue;
      const n = readClearance(t[k]);
      changed = true;
      if (n === null) errors[`${v}.${k}`] = 'Enter 0.1 to 50 m';
      else if (k === 'clearance') w.clearance = n;
      else {
        const { [k]: _was, ...rest } = w.uses ?? {};
        w.uses = n === undefined ? rest : { ...rest, [k]: n };
        if (!Object.keys(w.uses).length) delete w.uses;
      }
    }
    if (Object.values(w).some((q) => q != null)) next.wires[v] = w;
    else delete next.wires[v];
  }
  for (const [kv, t] of Object.entries(cross)) {
    if (t.trim() === crossText(now.crossMin[kv])) continue;
    const n = readNum(t, 0, 50);
    if (n === null) errors[kv] = 'Enter 0 to 50 m';
    // stored as 0, not left out: a missing value would come back as the default
    else next.crossMin[kv] = n ?? 0;
    changed = true;
  }
  if (gap.trim() !== String(now.surveyGap)) {
    const n = readNum(gap, 1, 1000);
    if (n === null) errors.surveyGap = 'Enter 1 to 1000 m';
    else next.surveyGap = n ?? DEFAULT_SURVEY_GAP;
    changed = true;
  }
  if (objectGap.trim() !== String(now.objectGap ?? '')) {
    const n = readNum(objectGap, 0.1, 50);
    if (n === null) errors.objectGap = 'Enter 0.1 to 50 m';
    else if (n === undefined) delete next.objectGap;
    else next.objectGap = n;
    changed = true;
  }
  return { next, errors, changed };
}

function readRows(structures: Record<string, Structure>, rows: Record<string, RowDraft>) {
  const patches: Record<string, Partial<Structure>> = {};
  const errors: Record<string, RowErrors> = {};
  // names as they will be after Save, so two rows can swap names
  const tagOf = (st: Structure) => (rows[st.id] ? rows[st.id].name.trim() || autoTag(st) : structureTag(st)).toLowerCase();
  const used = new Map<string, number>();
  for (const st of Object.values(structures)) used.set(tagOf(st), (used.get(tagOf(st)) ?? 0) + 1);
  for (const [id, d] of Object.entries(rows)) {
    const st = structures[id];
    if (!st) continue;
    const { patch, errors: found } = readDetails(st, d);
    const err: RowErrors = found;
    const name = d.name.trim();
    if (name !== (st.name ?? '')) {
      if (used.get(tagOf(st))! > 1) err.name = `"${name || autoTag(st)}" is already used; names must be unique`;
      patch.name = name || undefined;
    }
    if (Object.keys(err).length) errors[id] = err;
    if (Object.keys(patch).length) patches[id] = patch;
  }
  return { patches, errors };
}

/** Apply at once. An open info-panel edit takes the same values as saved, or closing that panel would undo them. */
function applyNow(patches: Record<string, Partial<Structure>>) {
  const before = useStore.getState().structures;
  useStore.getState().patchStructures(patches);
  const { edit, structures } = useStore.getState();
  if (!edit) return;
  const base = { ...edit.base };
  for (const id of Object.keys(structures)) {
    if (!base[id] || structures[id] === before[id]) continue;
    const turned = structures[id].rotation !== before[id].rotation ? { rotation: structures[id].rotation } : {};
    base[id] = { ...base[id], ...patches[id], ...turned };
  }
  useStore.setState({ edit: { id: edit.id, base } });
}

const StructureRow = memo(function StructureRow({ st, x, i, d, errors, onChange }: {
  st: Structure; x: number; i: number; d: RowDraft; errors?: RowErrors; onChange: (id: string, key: keyof RowDraft, v: string) => void;
}) {
  const hints: RowDraft = { ...detailsHints(st, d), name: autoTag(st) };
  const cell = (c: (typeof COLS)[number], k: number) => {
    const words = c.key === 'name' || c.key === 'typeCode';
    return (
      <td key={c.key} className={c.key === 'name' ? 'ls-name' : undefined}>
        <input
          data-row={i} data-col={k} className={words ? 'wide' : undefined} inputMode={words ? 'text' : 'decimal'} maxLength={words ? MAX_NAME : 12}
          aria-label={`${c.title}, ${structureTag(st)}`} aria-invalid={!!errors?.[c.key]} placeholder={hints[c.key]} value={d[c.key]}
          onChange={(e) => onChange(st.id, c.key, e.target.value)}
        />
      </td>
    );
  };
  return (
    <>
      <tr>
        {cell(COLS[0], 0)}
        <td className="r muted">{chainage(x)}</td>
        {COLS.slice(1).map((c, k) => cell(c, k + 1))}
      </tr>
      {errors && (
        <tr>
          <td colSpan={COLS.length + 1} className="ls-err bad">
            {COLS.filter((c) => errors[c.key]).map((c) => `${c.label.replace(' (m)', '')}: ${errors[c.key]}`).join(' · ')}
          </td>
        </tr>
      )}
    </>
  );
});

/** The clearances a standard gives for one voltage: shown, not typed. */
function StandardFields({ v, standard, circuits, onCircuits }: { v: VoltageId; standard: StandardId; circuits: 1 | 2; onCircuits: (n: 1 | 2) => void }) {
  const d = { standard, wires: circuits === 1 ? { [v]: { circuits } } : {} } as unknown as LineDesign;
  const rows = [null, ...LAND_USES.filter((u) => u !== 'other')].map((u) => ({ label: u ? LAND_USE_LABEL[u] : 'Unmarked ground', ...byStandard(d, v, u)! }));
  return (
    <>
      <p className="muted small">
        Ground clearance from the {STANDARDS[standard].label} (m). A stretch with a clearance of its own keeps it.
        {standard === 'ngcp' && rows.some((r) => r.by === 'pec') && ' Marked PEC: NGCP gives no value, or a lower one.'}
      </p>
      <dl className="ls-std">
        {rows.map((r) => <div key={r.label}><dt>{r.label}</dt><dd>{r.m.toFixed(2)}{standard === 'ngcp' && r.by === 'pec' && <span className="muted"> PEC</span>}</dd></div>)}
      </dl>
      {standard === 'ngcp' && BY_CIRCUITS.includes(VOLTAGES[v].kv) && (
        <label className="ls-line">
          <span>Circuits on the towers, {VOLTAGES[v].label}</span>
          <select value={circuits} onChange={(e) => onCircuits(e.target.value === '1' ? 1 : 2)}><option value={1}>One</option><option value={2}>Two</option></select>
        </label>
      )}
    </>
  );
}

const CROSSED = [...Object.values(VOLTAGES).map((q) => ({ label: q.label, wire: q.kv as number | 'gw' | 'comm' })), { label: 'Shield wire or OPGW', wire: 'gw' as const }, { label: 'Communication line', wire: 'comm' as const }];

/** The gaps a standard asks for between the conductors of one voltage and the lines they cross. */
function StandardGaps({ v, standard }: { v: VoltageId; standard: StandardId }) {
  return (
    <>
      <b>{VOLTAGES[v].label} conductors to</b>
      <dl className="ls-std">
        {CROSSED.map((c) => {
          const { m, by } = standardGap(standard, VOLTAGES[v].kv, c.wire);
          return <div key={c.label}><dt>{c.label}</dt><dd>{m.toFixed(2)}{by !== standard && <span className="muted"> {GAP_FROM[by]}</span>}</dd></div>;
        })}
      </dl>
    </>
  );
}

/** The constants and clearances of the lines of one voltage. `standard` takes the place of the typed clearances. */
function WireFields({ v, t, error, onChange, standard, children }: {
  v: VoltageId; standard?: React.ReactNode; t: WireText; error: (key: string) => string | undefined; onChange: (t: WireText) => void; children: React.ReactNode;
}) {
  const hints = wireHints(v, t);
  const input = (k: keyof WireText, label?: string) => (
    <input
      inputMode="decimal" maxLength={12} aria-label={label} placeholder={hints[k]} value={t[k]} aria-invalid={!!error(`${v}.${k}`)}
      onChange={(e) => onChange({ ...t, [k]: e.target.value })}
    />
  );
  const field = (c: (typeof CLEARANCES)[number]) => (
    <label key={c.key} title={c.title}>
      <span className="muted">{c.label}</span>
      {input(c.key)}
      {error(`${v}.${c.key}`) && <span className="bad">{error(`${v}.${c.key}`)}</span>}
    </label>
  );
  const wrong = WIRE_ROWS.flatMap((r) => r.keys.flatMap((k, i) => {
    const err = error(`${v}.${k}`);
    return err ? [`${r.label}, ${LOAD_LABEL[CONDITIONS[i]].toLowerCase()}: ${err}`] : [];
  }));
  return (
    <fieldset className="ls-volt">
      <legend>{VOLTAGES[v].label}</legend>
      <table className="ls-wires">
        <thead>
          <tr>
            <th scope="col">Constant (m)</th>
            {CONDITIONS.map((c) => <th key={c} scope="col">{LOAD_LABEL[c]}</th>)}
          </tr>
        </thead>
        <tbody>
          {WIRE_ROWS.map((r) => (
            <tr key={r.label}>
              <th scope="row">{r.label}</th>
              {r.keys.map((k, i) => <td key={k}>{input(k, `${VOLTAGES[v].label}, ${r.label}, ${LOAD_LABEL[CONDITIONS[i]].toLowerCase()} constant (m)`)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {wrong.map((w) => <p key={w} className="bad small">{w}</p>)}
      {wireWarnings(v, t).map((w) => <p key={w} className="ls-warn small" role="status">{w}</p>)}
      {children}
      {standard ?? (
        <>
          <div className="ls-fields">{field(CLEARANCES[0])}</div>
          <p className="muted small">Ground clearance by land use, for the stretches marked with one. Empty = the clearance line's value.</p>
          <div className="ls-fields">{CLEARANCES.slice(1).map(field)}</div>
        </>
      )}
    </fieldset>
  );
}

export function LineSettings({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  const structures = useStore((s) => s.structures);
  const design = useStore((s) => s.design);
  const box = useRef<HTMLDivElement>(null);
  const [wires, setWires] = useState<Record<string, WireText>>(() => Object.fromEntries(profile.spans.map((s) => [s.voltage, wireText(design.wires[s.voltage])])));
  const [cross, setCross] = useState<Record<string, string>>(() =>
    Object.fromEntries(['34.5', '69', '138', '230', ...Object.keys(design.crossMin)].map((kv) => [kv, crossText(design.crossMin[kv])])));
  const [rows, setRows] = useState<Record<string, RowDraft>>(() =>
    Object.fromEntries(profile.stations.map((s) => structures[s.id]).filter(Boolean).map((st) => [st.id, { ...detailsDraft(st), name: st.name ?? '' }])));
  const [gap, setGap] = useState(() => String(design.surveyGap));
  const [objectGap, setObjectGap] = useState(() => String(design.objectGap ?? ''));
  // the tension window keeps what is typed in it here, so going back and forth loses nothing
  const [tension, setTension] = useState<VoltageId | null>(null);
  const [sagDrafts, setSagDrafts] = useState<Partial<Record<VoltageId, SagDraft>>>({});
  const [waiting, setWaiting] = useState<Partial<Record<VoltageId, Waiting>>>({});
  const [towerRows, setTowerRows] = useState<TowerDraft[]>(() => towerDrafts(design.towers));
  const [weightAt, setWeightAt] = useState(design.weightAt);
  const [standard, setStandard] = useState(design.standard);
  /** The voltages with one circuit. */
  const [single, setSingle] = useState<VoltageId[]>(() => (Object.keys(wires) as VoltageId[]).filter((v) => design.wires[v]?.circuits === 1));
  /** How often Save found something wrong; errors show from the first time on. */
  const [tried, setTried] = useState(0);

  // a standard hides the typed clearances: a mistake left in one must not block Save unseen
  const typed = useMemo(() => (!standard ? wires : Object.fromEntries(Object.entries(wires).map(([v, t]) => {
    const was = wireText(design.wires[v as VoltageId]);
    return [v, { ...t, ...Object.fromEntries(CLEARANCES.filter((c) => readClearance(t[c.key]) === null).map((c) => [c.key, was[c.key]])) }];
  }))), [design, wires, standard]);
  const typedCross = useMemo(() => (!standard ? cross : Object.fromEntries(Object.entries(cross).map(([kv, t]) => [kv, readNum(t, 0, 50) === null ? crossText(design.crossMin[kv]) : t]))), [design, cross, standard]);
  const line = useMemo(() => readLineDesign(design, typed, typedCross, gap, objectGap), [design, typed, typedCross, gap, objectGap]);
  const towers = useMemo(() => readTowers(design.towers, towerRows), [design.towers, towerRows]);
  const details = useMemo(() => readRows(structures, rows), [structures, rows]);
  const wrong = [line, towers, details].some((d) => Object.keys(d.errors).length > 0);
  const used = Object.values(waiting);
  const sagText = (d: SagDraft) => JSON.stringify(d);
  /** Typed in the tension window since its values were last used or saved. */
  const unused = (v: VoltageId) => !!sagDrafts[v] && sagText(sagDrafts[v]!) !== sagText(waiting[v]?.draft ?? sagDraft(design.sag[v]));
  const notUsed = (Object.keys(sagDrafts) as VoltageId[]).filter(unused);
  const circuitsChanged = (Object.keys(wires) as VoltageId[]).some((v) => single.includes(v) !== (design.wires[v]?.circuits === 1));
  const designChanged = used.length > 0 || standard !== design.standard || circuitsChanged || line.changed || towers.changed || weightAt !== design.weightAt;

  useEffect(() => { if (tried) box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [tried]);
  // back from the tension window: on to the button that opened it
  const cameFrom = useRef<VoltageId | null>(null);
  useEffect(() => {
    if (!tension && cameFrom.current) box.current?.querySelector<HTMLElement>(`[data-tension="${cameFrom.current}"]`)?.focus();
    cameFrom.current = tension;
  }, [tension]);

  const onChange = useCallback((id: string, key: keyof RowDraft, v: string) => setRows((r) => ({ ...r, [id]: { ...r[id], [key]: v } })), []);
  const save = () => {
    if (wrong) return setTried((n) => n + 1);
    if (notUsed.length && !confirm(`The tension data typed for ${notUsed.map((v) => VOLTAGES[v].label).join(', ')} is not used yet and will be lost. Save the rest?`)) return;
    const next: LineDesign = { ...line.next, towers: towers.towers, weightAt, standard };
    if (!standard) delete next.standard;
    if (circuitsChanged) {
      next.wires = { ...next.wires };
      for (const v of Object.keys(wires) as VoltageId[]) {
        const { circuits: _was, ...rest } = next.wires[v] ?? {};
        const w: WireDesign = single.includes(v) ? { ...rest, circuits: 1 } : rest;
        if (Object.keys(w).length) next.wires[v] = w;
        else delete next.wires[v];
      }
    }
    if (used.length) {
      for (const [v, w] of Object.entries(waiting)) next.sag = { ...next.sag, [v]: w.design };
      useStore.getState().applySag(next, Object.assign({}, ...used.map((w) => w.spans)));
    } else if (designChanged) useStore.getState().setDesign(next);
    if (Object.keys(details.patches).length) applyNow(details.patches);
    onClose();
  };
  // Esc or a click outside must not throw typed values away unasked
  const leave = () => {
    const dirty = wrong || designChanged || notUsed.length > 0 || Object.keys(details.patches).length > 0;
    if (!dirty || confirm('Close without saving the changes?')) onClose();
  };

  const dropWaiting = (v: VoltageId) => {
    setWires({ ...wires, [v]: takeBack(wires[v], waiting[v]) });
    const { [v]: _gone, ...rest } = waiting;
    setWaiting(rest);
    // the button pressed goes away with it
    box.current?.querySelector<HTMLElement>(`[data-tension="${v}"]`)?.focus();
  };
  if (tension) {
    const v = tension;
    const draft = sagDrafts[v] ?? sagDraft(design.sag[v]);
    return (
      <SagTension
        v={v} profile={profile} draft={draft} onBack={() => setTension(null)}
        onDraft={(d) => setSagDrafts((all) => ({ ...all, [v]: d }))}
        onUse={(u) => {
          const text = takeBack(wires[v], waiting[v]);
          const set = Object.fromEntries(Object.entries(u.line ?? {}).map(([k, n]) => [k, String(n)])) as Partial<WireText>;
          // worked out without wind: a wind constant from before belongs to another tension
          if (u.line) for (const [k, of] of [['windC', 'C'], ['windGwC', 'gwC']] as const) if (set[of] != null) set[k] ??= '';
          const before = Object.fromEntries(Object.keys(set).map((k) => [k, text[k as keyof WireText]])) as Partial<WireText>;
          setWires({ ...wires, [v]: { ...text, ...set } });
          setWaiting({ ...waiting, [v]: { ...u, draft, before } });
          setTension(null);
        }}
      />
    );
  }

  const error = (key: string) => (tried ? line.errors[key] : undefined);
  const shown = profile.stations.filter((s) => structures[s.id] && rows[s.id]);
  return (
    <Modal label="Line settings" className="line-settings" onClose={leave}>
      <div className="info-head"><b>Line settings</b><button className="x" onClick={leave} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <div className="ls-body" ref={box}>
        <h4><Icon name="clearance" /> Clearance standard</h4>
        <label className="ls-line">
          <span>Clearances for this project</span>
          <select value={standard ?? 'own'} onChange={(e) => setStandard(e.target.value === 'own' ? undefined : (e.target.value as StandardId))}>
            <option value="own">My own values</option>
            {(Object.keys(STANDARDS) as StandardId[]).map((k) => <option key={k} value={k}>{STANDARDS[k].label}</option>)}
          </select>
        </label>
        <p className="muted small">
          {standard
            ? 'Used for every line in this project. Your own values are kept, and come back when you choose them again. The sources are in Project, Clearance tables.'
            : 'The values typed below are used. NGCP asks new lines to follow its own standard; PEC is the code minimum.'}
        </p>
        <h4><Icon name="sag" /> Sag and clearance</h4>
        <p className="muted small">
          The constants come from the sag-tension design: H/w at each temperature. Ground clearance is checked hot.
          These values apply to every line of the same voltage in this project. Empty = the value shown; without a cold or wind constant, that condition is not checked.
          The wind constant is the horizontal tension with wind divided by the bare weight of the wire. It is used for weight spans only.
        </p>
        {(Object.keys(wires) as VoltageId[]).map((v) => (
          <WireFields
            key={v} v={v} t={wires[v]} error={error} onChange={(t) => setWires({ ...wires, [v]: t })}
            standard={standard && (
              <StandardFields
                v={v} standard={standard} circuits={single.includes(v) ? 1 : 2}
                onCircuits={(n) => setSingle(n === 1 ? [...single, v] : single.filter((q) => q !== v))}
              />
            )}
          >
            <div className="info-actions ls-tension">
              <button data-tension={v} onClick={() => setTension(v)} aria-label={`Work out from tension, ${VOLTAGES[v].label}`}>Work out from tension</button>
              {waiting[v] && <button onClick={() => dropWaiting(v)}>Do not use</button>}
              <span className="ls-warn small" role="status">
                {waiting[v]?.line && 'Constants worked out from tension wait for Save. '}
                {waiting[v]?.spans && `Constants by section wait for Save. The spans of this line then use them in place of the ones above (${Object.keys(waiting[v]!.spans!).length} in all). `}
                {unused(v) && 'Tension data typed but not used yet is not saved.'}
              </span>
            </div>
          </WireFields>
        ))}
        <h4><Icon name="landUse" /> Trees and buildings</h4>
        <label className="ls-line">
          <span>Smallest gap below the conductors</span>
          <input inputMode="decimal" maxLength={12} placeholder="None" value={objectGap} aria-invalid={!!error('objectGap')} onChange={(e) => setObjectGap(e.target.value)} />
          <span>m. Empty = not checked</span>
          {error('objectGap') && <span className="bad">{error('objectGap')}</span>}
        </label>
        <h4><Icon name="survey" /> Surveyed ground</h4>
        <label className="ls-line">
          <span>Join surveyed ground levels up to</span>
          <input inputMode="decimal" maxLength={12} placeholder={String(DEFAULT_SURVEY_GAP)} value={gap} aria-invalid={!!error('surveyGap')} onChange={(e) => setGap(e.target.value)} />
          <span>m apart</span>
          {error('surveyGap') && <span className="bad">{error('surveyGap')}</span>}
        </label>
        <TowerTypes rows={towerRows} errors={tried ? towers.errors : {}} weightAt={weightAt} onRows={setTowerRows} onWeightAt={setWeightAt} />
        <h4><Icon name="crossing" /> Minimum gap to crossing lines</h4>
        {standard ? (
          <>
            <p className="muted small">
              Vertical gap from the {STANDARDS[standard].label} (m), by the voltages of both lines. A crossing with a minimum of its own keeps it.
              {standard === 'ngcp' && ' NGCP formula: worked out the way its table is, for a voltage it leaves out. PEC: NGCP gives no value.'}
            </p>
            {(Object.keys(wires) as VoltageId[]).map((v) => <StandardGaps key={v} v={v} standard={standard} />)}
          </>
        ) : (
        <>
        <p className="muted small">Vertical gap to keep to a crossing line of each voltage, in the whole project. Empty or 0 = no minimum.</p>
        <div className="ls-fields">
          {Object.keys(cross).sort((a, b) => Number(a) - Number(b)).map((kv) => (
            <label key={kv}>
              <span className="muted">{kv} kV (m)</span>
              <input
                inputMode="decimal" maxLength={12} placeholder="None" value={cross[kv]} aria-invalid={!!error(kv)}
                onChange={(e) => setCross({ ...cross, [kv]: e.target.value })}
              />
              {error(kv) && <span className="bad">{error(kv)}</span>}
            </label>
          ))}
        </div>
        </>
        )}
        <h4><Icon name="suspension" /> Structures</h4>
        <p className="muted small">
          OPGW, top, middle and bottom are where the wires attach, above ground: fill in all four or none.
          Empty fields use the value shown in them. Up, down and Enter move between rows.
        </p>
        <div className="ls-scroll">
          <table>
            <thead>
              <tr>
                <th className="ls-name">Name</th>
                <th className="r">Station</th>
                {DETAIL_FIELDS.map((f) => <th key={f.key} title={f.title}>{f.label}</th>)}
              </tr>
            </thead>
            <tbody onKeyDown={rowKeys}>
              {shown.map((s, i) => (
                <StructureRow key={s.x ? s.id : `${s.id}-start`} st={structures[s.id]} x={s.x} i={i} d={rows[s.id]} errors={tried ? details.errors[s.id] : undefined} onChange={onChange} />
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="info-actions imp-actions">
        {tried > 0 && wrong && <span className="bad small" role="alert">Correct the marked values to save</span>}
        <button className="primary" onClick={save}>Save</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
