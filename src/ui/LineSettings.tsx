import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { STANDARDS } from '../catalog/clearances';
import { VoltageId, VOLTAGES } from '../catalog/voltages';
import { LineDesign, WIRE_KEYS } from '../core/lineDesign';
import { autoTag, MAX_NAME, structureTag, useStore } from '../core/store';
import type { Structure } from '../core/types';
import { chainage, Profile } from '../network/profile';
import { applyNow } from './applyNow';
import { Modal } from './Modal';
import { openCriteria } from './openCriteria';
import { sagDraft, SagDraft } from './sagDraft';
import { SagTension, SagUse } from './SagTension';
import { DETAIL_FIELDS, detailsDraft, DetailsDraft, DetailsErrors, detailsHints, readDetails } from './StructureDetails';
import { rowKeys } from './TowerTypes';
import { WireTable } from './WireTable';
import { CONSTANT_ERROR, readWire, WireText, wireText } from './wireText';
import './lineSettings.css';
import { Icon } from './Icons';

// What belongs to one line in one window: the names, heights and levels of its structures, and its
// sag worked out from a tension. Nothing is changed until Save. The values of the whole project
// (clearances, sag constants, tower types) are typed in the Design criteria window.

type RowDraft = DetailsDraft & { name: string };
type RowErrors = DetailsErrors & { name?: string };

const COLS: { key: keyof RowDraft; label: string; title: string }[] = [{ key: 'name', label: 'Name', title: 'Name' }, ...DETAIL_FIELDS];

/** Constants worked out from a tension, waiting for Save. `before` = the text they replaced in the constants fields. */
interface Waiting extends SagUse { draft: SagDraft; before: Partial<WireText> }

/** The text without the worked-out constants; one changed by hand since then is kept. */
function takeBack(t: WireText, w: Waiting | undefined): WireText {
  const out = { ...t };
  for (const k of WIRE_KEYS) if (w?.before[k] != null && t[k] === String(w.line?.[k] ?? '')) out[k] = w.before[k]!;
  return out;
}

function readLineDesign(now: LineDesign, wires: Record<string, WireText>) {
  const next: LineDesign = { ...now, wires: { ...now.wires } };
  const errors: Record<string, string> = {};
  let changed = false;
  for (const [id, t] of Object.entries(wires)) {
    const v = id as VoltageId;
    const r = readWire(now.wires[v], t, (k) => { errors[`${v}.${k}`] = CONSTANT_ERROR; });
    if (!r.changed) continue;
    changed = true;
    if (Object.values(r.wire).some((q) => q != null)) next.wires[v] = r.wire;
    else delete next.wires[v];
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
  const [rows, setRows] = useState<Record<string, RowDraft>>(() =>
    Object.fromEntries(profile.stations.map((s) => structures[s.id]).filter(Boolean).map((st) => [st.id, { ...detailsDraft(st), name: st.name ?? '' }])));
  // the tension window keeps what is typed in it here, so going back and forth loses nothing
  const [tension, setTension] = useState<VoltageId | null>(null);
  const [sagDrafts, setSagDrafts] = useState<Partial<Record<VoltageId, SagDraft>>>({});
  const [waiting, setWaiting] = useState<Partial<Record<VoltageId, Waiting>>>({});
  const { standard } = design;
  /** How often Save found something wrong; errors show from the first time on. */
  const [tried, setTried] = useState(0);

  const line = useMemo(() => readLineDesign(design, wires), [design, wires]);
  const details = useMemo(() => readRows(structures, rows), [structures, rows]);
  const wrong = [line, details].some((d) => Object.keys(d.errors).length > 0);
  const used = Object.values(waiting);
  const sagText = (d: SagDraft) => JSON.stringify(d);
  /** Typed in the tension window since its values were last used or saved. */
  const unused = (v: VoltageId) => !!sagDrafts[v] && sagText(sagDrafts[v]!) !== sagText(waiting[v]?.draft ?? sagDraft(design.sag[v]));
  const notUsed = (Object.keys(sagDrafts) as VoltageId[]).filter(unused);
  const designChanged = used.length > 0 || line.changed;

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
    const next = line.next;
    if (used.length) {
      for (const [v, w] of Object.entries(waiting)) next.sag = { ...next.sag, [v]: w.design };
      useStore.getState().applySag(next, Object.assign({}, ...used.map((w) => w.spans)));
    } else if (designChanged) useStore.getState().setDesign(next);
    if (Object.keys(details.patches).length) applyNow(details.patches);
    onClose();
  };
  // Esc or a click outside must not throw typed values away unasked
  const mayLeave = () => {
    const dirty = wrong || designChanged || notUsed.length > 0 || Object.keys(details.patches).length > 0;
    return !dirty || confirm('Close without saving the changes?');
  };
  const leave = () => { if (mayLeave()) onClose(); };
  const toCriteria = (at?: string) => {
    if (!mayLeave()) return;
    onClose();
    openCriteria(at);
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

  const shown = profile.stations.filter((s) => structures[s.id] && rows[s.id]);
  return (
    <Modal label="Line settings" className="line-settings" onClose={leave}>
      <div className="info-head"><b>Line settings</b><button className="x" onClick={leave} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <div className="ls-body" ref={box}>
        <div className="ls-line">
          <span>Clearances ({standard ? STANDARDS[standard].label : 'my own values'}), gaps, weather cases, sag constants and tower types count for every line. They are in</span>
          <button className="btn" onClick={() => toCriteria()}>Design criteria</button>
        </div>
        <h4><Icon name="sag" /> Sag</h4>
        <p className="muted small">The constants in use, H/w at each temperature. Grey = not entered, the usual value is used. Type them in the Design criteria, or work them out from a tension with the sections of this line.</p>
        {(Object.keys(wires) as VoltageId[]).map((v) => (
          <fieldset key={v} className="ls-volt">
            <legend>{VOLTAGES[v].label}</legend>
            <WireTable v={v} t={wires[v]} />
            <div className="info-actions ls-tension">
              <button data-tension={v} onClick={() => setTension(v)} aria-label={`Work out from tension, ${VOLTAGES[v].label}`}>Work out from tension</button>
              <button onClick={() => toCriteria(`wires:${v}`)} aria-label={`Type the constants, ${VOLTAGES[v].label}`}>Type the constants</button>
              {waiting[v] && <button onClick={() => dropWaiting(v)}>Do not use</button>}
              <span className="ls-warn small" role="status">
                {waiting[v]?.line && 'Constants worked out from tension wait for Save. '}
                {waiting[v]?.spans && `Constants by section wait for Save. The spans of this line then use them in place of the ones above (${Object.keys(waiting[v]!.spans!).length} in all). `}
                {unused(v) && 'Tension data typed but not used yet is not saved.'}
              </span>
            </div>
          </fieldset>
        ))}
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
