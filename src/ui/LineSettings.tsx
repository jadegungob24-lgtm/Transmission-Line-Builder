import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { groundClearance, VoltageId, VOLTAGES } from '../catalog/voltages';
import type { LineDesign, WireDesign } from '../core/lineDesign';
import { autoTag, MAX_NAME, structureTag, useStore } from '../core/store';
import type { Structure } from '../core/types';
import { chainage, Profile } from '../network/profile';
import { Modal } from './Modal';
import { DETAIL_FIELDS, detailsDraft, DetailsDraft, DetailsErrors, detailsHints, readDetails, readNum } from './StructureDetails';
import './lineSettings.css';

// The values of a whole line in one window: how its wires hang, the clearances to keep,
// and the design details of every structure. Nothing is changed until Save.

type RowDraft = DetailsDraft & { name: string };
type RowErrors = DetailsErrors & { name?: string };
type WireText = Record<keyof WireDesign, string>;

const COLS: { key: keyof RowDraft; label: string; title: string }[] = [{ key: 'name', label: 'Name', title: 'Name' }, ...DETAIL_FIELDS];
const WIRE_COLS: { key: keyof WireDesign; label: string; title: string; min: number; max: number; err: string }[] = [
  { key: 'C', label: 'Conductor constant (m)', title: 'Catenary constant H/w of the conductors', min: 50, max: 20000, err: 'Enter 50 to 20000 m' },
  { key: 'gwC', label: 'OPGW constant (m)', title: 'Catenary constant H/w of the OPGW', min: 50, max: 20000, err: 'Enter 50 to 20000 m' },
  { key: 'clearance', label: 'Clearance line (m)', title: 'Distance of the clearance line below the bottom conductor', min: 0.1, max: 50, err: 'Enter 0.1 to 50 m' },
];
const standard = (v: VoltageId): Required<WireDesign> => ({ C: VOLTAGES[v].catenaryC, gwC: VOLTAGES[v].catenaryC * 1.2, clearance: groundClearance(VOLTAGES[v].kv) });

const wireText = (w: WireDesign | undefined): WireText => ({ C: String(w?.C ?? ''), gwC: String(w?.gwC ?? ''), clearance: String(w?.clearance ?? '') });
const crossText = (v: number | undefined) => (v ? String(v) : '');

function readLineDesign(now: LineDesign, wires: Record<string, WireText>, cross: Record<string, string>) {
  const next: LineDesign = { wires: { ...now.wires }, crossMin: { ...now.crossMin } };
  const errors: Record<string, string> = {};
  let changed = false;
  for (const [id, t] of Object.entries(wires)) {
    const v = id as VoltageId;
    const was = wireText(now.wires[v]);
    const w: WireDesign = { ...now.wires[v] };
    for (const c of WIRE_COLS) {
      if (t[c.key].trim() === was[c.key]) continue;
      const n = readNum(t[c.key], c.min, c.max);
      if (n === null) errors[`${v}.${c.key}`] = c.err;
      else w[c.key] = n;
      changed = true;
    }
    if (w.C || w.gwC || w.clearance) next.wires[v] = w;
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

export function LineSettings({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  const structures = useStore((s) => s.structures);
  const design = useStore((s) => s.design);
  const box = useRef<HTMLDivElement>(null);
  const [wires, setWires] = useState<Record<string, WireText>>(() => Object.fromEntries(profile.spans.map((s) => [s.voltage, wireText(design.wires[s.voltage])])));
  const [cross, setCross] = useState<Record<string, string>>(() =>
    Object.fromEntries(['34.5', '69', '138', '230', ...Object.keys(design.crossMin)].map((kv) => [kv, crossText(design.crossMin[kv])])));
  const [rows, setRows] = useState<Record<string, RowDraft>>(() =>
    Object.fromEntries(profile.stations.map((s) => structures[s.id]).filter(Boolean).map((st) => [st.id, { ...detailsDraft(st), name: st.name ?? '' }])));
  /** How often Save found something wrong; errors show from the first time on. */
  const [tried, setTried] = useState(0);

  const line = useMemo(() => readLineDesign(design, wires, cross), [design, wires, cross]);
  const details = useMemo(() => readRows(structures, rows), [structures, rows]);
  const wrong = Object.keys(line.errors).length + Object.keys(details.errors).length > 0;

  useEffect(() => { if (tried) box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [tried]);

  const onChange = useCallback((id: string, key: keyof RowDraft, v: string) => setRows((r) => ({ ...r, [id]: { ...r[id], [key]: v } })), []);
  const save = () => {
    if (wrong) return setTried((n) => n + 1);
    if (line.changed) useStore.getState().setDesign(line.next);
    if (Object.keys(details.patches).length) applyNow(details.patches);
    onClose();
  };
  // Esc or a click outside must not throw typed values away unasked
  const leave = () => {
    const dirty = wrong || line.changed || Object.keys(details.patches).length > 0;
    if (!dirty || confirm('Close without saving the changes?')) onClose();
  };
  const onKey = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' || e.key === 'Enter' ? 1 : 0;
    if (!step || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    const { row, col } = e.target.dataset;
    const to = box.current?.querySelector<HTMLInputElement>(`input[data-row="${Number(row) + step}"][data-col="${col}"]`);
    to?.focus();
    to?.select();
  };

  const error = (key: string) => (tried ? line.errors[key] : undefined);
  const shown = profile.stations.filter((s) => structures[s.id] && rows[s.id]);
  return (
    <Modal label="Line settings" className="line-settings" onClose={leave}>
      <div className="info-head"><b>Line settings</b><button className="x" onClick={leave} title="Close (Esc)" aria-label="Close">×</button></div>
      <div className="ls-body" ref={box}>
        <h4>Sag and clearance</h4>
        <p className="muted small">
          The constants come from the sag-tension design: H/w at the temperature being drawn, e.g. the hot curve for clearances.
          These values apply to every line of the same voltage in this project. Empty = the standard value shown.
        </p>
        {(Object.keys(wires) as VoltageId[]).map((v) => (
          <fieldset key={v} className="ls-fields">
            <legend>{VOLTAGES[v].label}</legend>
            {WIRE_COLS.map((c) => {
              const err = error(`${v}.${c.key}`);
              return (
                <label key={c.key} title={c.title}>
                  <span className="muted">{c.label}</span>
                  <input
                    inputMode="decimal" maxLength={12} placeholder={String(+standard(v)[c.key].toFixed(2))} value={wires[v][c.key]} aria-invalid={!!err}
                    onChange={(e) => setWires({ ...wires, [v]: { ...wires[v], [c.key]: e.target.value } })}
                  />
                  {err && <span className="bad">{err}</span>}
                </label>
              );
            })}
          </fieldset>
        ))}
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
            <tbody onKeyDown={onKey}>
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
