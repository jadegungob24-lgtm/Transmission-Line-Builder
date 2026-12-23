import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { groundClearance, VoltageId, VOLTAGES } from '../catalog/voltages';
import { Condition, CONDITION_LABEL, LAND_USE_LABEL, LAND_USES, LandUse, LineDesign, WIRE_KEYS, WireConstants, WireDesign } from '../core/lineDesign';
import { autoTag, MAX_NAME, structureTag, useStore } from '../core/store';
import { DEFAULT_SURVEY_GAP } from '../core/surveyGround';
import type { Structure } from '../core/types';
import { chainage, Profile } from '../network/profile';
import { COLD_NEEDS_CONDUCTOR, constantWarnings } from './constantWarnings';
import { Modal } from './Modal';
import { DETAIL_FIELDS, detailsDraft, DetailsDraft, DetailsErrors, detailsHints, readDetails, readNum } from './StructureDetails';
import { readTowers, rowKeys, TowerDraft, towerDrafts, TowerTypes } from './TowerTypes';
import './lineSettings.css';

// The values of a whole line in one window: how its wires hang, the clearances to keep,
// and the design details of every structure. Nothing is changed until Save.

type RowDraft = DetailsDraft & { name: string };
type RowErrors = DetailsErrors & { name?: string };
type WireText = Record<keyof WireConstants | 'clearance' | LandUse, string>;

const COLS: { key: keyof RowDraft; label: string; title: string }[] = [{ key: 'name', label: 'Name', title: 'Name' }, ...DETAIL_FIELDS];
const CONDITIONS: Condition[] = ['everyday', 'hot', 'cold'];
/** The constants of each wire, in the order of CONDITIONS. */
const WIRE_ROWS: { label: string; keys: (keyof WireConstants)[] }[] = [
  { label: 'Conductor', keys: ['C', 'hotC', 'coldC'] },
  { label: 'OPGW', keys: ['gwC', 'hotGwC', 'coldGwC'] },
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
    coldC: 'Not set', coldGwC: 'Not set',
    clearance: show(groundClearance(VOLTAGES[v].kv)), rail: clearance, road: clearance, farm: clearance, pedestrian: clearance, other: clearance,
  };
}

function wireWarnings(v: VoltageId, t: WireText): string[] {
  const num = (k: keyof WireConstants) => readC(t[k]) ?? undefined;
  const C = num('C') ?? VOLTAGES[v].catenaryC;
  return [
    ...constantWarnings('Conductor', C, num('hotC'), num('coldC')),
    ...constantWarnings('OPGW', num('gwC') ?? VOLTAGES[v].catenaryC * 1.2, num('hotGwC'), num('coldGwC')),
    ...(num('coldGwC') && !t.coldC.trim() ? [COLD_NEEDS_CONDUCTOR] : []),
  ];
}

function readLineDesign(now: LineDesign, wires: Record<string, WireText>, cross: Record<string, string>, gap: string) {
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

/** The constants and clearances of the lines of one voltage. */
function WireFields({ v, t, error, onChange }: { v: VoltageId; t: WireText; error: (key: string) => string | undefined; onChange: (t: WireText) => void }) {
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
    return err ? [`${r.label}, ${CONDITION_LABEL[CONDITIONS[i]].toLowerCase()}: ${err}`] : [];
  }));
  return (
    <fieldset className="ls-volt">
      <legend>{VOLTAGES[v].label}</legend>
      <table className="ls-wires">
        <thead>
          <tr>
            <th scope="col">Constant (m)</th>
            {CONDITIONS.map((c) => <th key={c} scope="col">{CONDITION_LABEL[c]}</th>)}
          </tr>
        </thead>
        <tbody>
          {WIRE_ROWS.map((r) => (
            <tr key={r.label}>
              <th scope="row">{r.label}</th>
              {r.keys.map((k, i) => <td key={k}>{input(k, `${VOLTAGES[v].label}, ${r.label}, ${CONDITION_LABEL[CONDITIONS[i]].toLowerCase()} constant (m)`)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {wrong.map((w) => <p key={w} className="bad small">{w}</p>)}
      {wireWarnings(v, t).map((w) => <p key={w} className="ls-warn small" role="status">{w}</p>)}
      <div className="ls-fields">{field(CLEARANCES[0])}</div>
      <p className="muted small">Ground clearance by land use, for the stretches marked with one. Empty = the clearance line's value.</p>
      <div className="ls-fields">{CLEARANCES.slice(1).map(field)}</div>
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
  const [towerRows, setTowerRows] = useState<TowerDraft[]>(() => towerDrafts(design.towers));
  const [weightAt, setWeightAt] = useState(design.weightAt);
  /** How often Save found something wrong; errors show from the first time on. */
  const [tried, setTried] = useState(0);

  const line = useMemo(() => readLineDesign(design, wires, cross, gap), [design, wires, cross, gap]);
  const towers = useMemo(() => readTowers(design.towers, towerRows), [design.towers, towerRows]);
  const details = useMemo(() => readRows(structures, rows), [structures, rows]);
  const wrong = [line, towers, details].some((d) => Object.keys(d.errors).length > 0);
  const designChanged = line.changed || towers.changed || weightAt !== design.weightAt;

  useEffect(() => { if (tried) box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [tried]);

  const onChange = useCallback((id: string, key: keyof RowDraft, v: string) => setRows((r) => ({ ...r, [id]: { ...r[id], [key]: v } })), []);
  const save = () => {
    if (wrong) return setTried((n) => n + 1);
    if (designChanged) useStore.getState().setDesign({ ...line.next, towers: towers.towers, weightAt });
    if (Object.keys(details.patches).length) applyNow(details.patches);
    onClose();
  };
  // Esc or a click outside must not throw typed values away unasked
  const leave = () => {
    const dirty = wrong || designChanged || Object.keys(details.patches).length > 0;
    if (!dirty || confirm('Close without saving the changes?')) onClose();
  };

  const error = (key: string) => (tried ? line.errors[key] : undefined);
  const shown = profile.stations.filter((s) => structures[s.id] && rows[s.id]);
  return (
    <Modal label="Line settings" className="line-settings" onClose={leave}>
      <div className="info-head"><b>Line settings</b><button className="x" onClick={leave} title="Close (Esc)" aria-label="Close">×</button></div>
      <div className="ls-body" ref={box}>
        <h4>Sag and clearance</h4>
        <p className="muted small">
          The constants come from the sag-tension design: H/w at each temperature. Ground clearance is checked hot.
          These values apply to every line of the same voltage in this project. Empty = the value shown; without a cold constant, cold is not checked.
        </p>
        {(Object.keys(wires) as VoltageId[]).map((v) => (
          <WireFields key={v} v={v} t={wires[v]} error={error} onChange={(t) => setWires({ ...wires, [v]: t })} />
        ))}
        <h4>Surveyed ground</h4>
        <label className="ls-line">
          <span>Join surveyed ground levels up to</span>
          <input inputMode="decimal" maxLength={12} placeholder={String(DEFAULT_SURVEY_GAP)} value={gap} aria-invalid={!!error('surveyGap')} onChange={(e) => setGap(e.target.value)} />
          <span>m apart</span>
          {error('surveyGap') && <span className="bad">{error('surveyGap')}</span>}
        </label>
        <TowerTypes rows={towerRows} errors={tried ? towers.errors : {}} weightAt={weightAt} onRows={setTowerRows} onWeightAt={setWeightAt} />
        <h4>Minimum gap to crossing lines</h4>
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
        <h4>Structures</h4>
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
                <StructureRow key={s.id} st={structures[s.id]} x={s.x} i={i} d={rows[s.id]} errors={tried ? details.errors[s.id] : undefined} onChange={onChange} />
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
