import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../core/store';
import { EVERY_KEYS, QTY_COLUMNS, RULE_FIELDS, SET_KEYS, TakeoffRules } from '../core/takeoff';
import { Modal } from './Modal';
import { openCriteria } from './openCriteria';
import { readNum } from './StructureDetails';
import { rowKeys } from './TowerTypes';
import './lineSettings.css';
import './structureList.css';
import type { IconName } from './iconData';
import { Icon } from './Icons';

// The rules the quantities of a project follow, in one window. Nothing is changed until Save.

type NumKey = (typeof RULE_FIELDS)[number]['key'];
const GROUPS: { icon: IconName; title: string; note?: string; fields: [NumKey, string][] }[] = [
  { icon: 'insulator', title: 'Insulators in one string set', note: 'These, and the spacer dampers below, depend on the wires per phase. Check them when you change it. A line can have its own numbers, in the quantities.', fields: [['insSuspension', 'Suspension (pieces)'], ['insTension', 'Tension (pieces)'], ['insJumper', 'Jumper (pieces)']] },
  { icon: 'span', title: 'Spacers', note: 'Spacer dampers are rounded up in each span. The first and last structure take half the jumper spacers of the tower beside them.',
    fields: [['damperSet', 'Spacer dampers'], ['damperEvery', 'For every (m)'], ['jumperSpacer', 'Jumper spacers per tower']] },
  { icon: 'suspension', title: 'Suspension towers', note: 'After this many in a row, a tower with tension strings has to follow. The quantities say where a line has more.', fields: [['maxSuspension', 'Most in a row']] },
  { icon: 'line', title: 'Conductor', note: 'Phase positions are three for each circuit. Each reel takes one joint, counted before the length for sag is added.',
    fields: [['phases', 'Phase positions'], ['bundle', 'Wires per phase'], ['extraPct', 'Added for sag (%)'], ['jointEvery', 'Conductor per reel (m)'], ['boxEvery', 'Joint boxes at most apart (m)'], ['sleevesPerJoint', 'Repair sleeves per joint']] },
  { icon: 'opgw', title: 'OPGW', fields: [['gwWires', 'Wires'], ['gwExtraPct', 'Added for sag (%)']] },
];
const label = (k: string) => QTY_COLUMNS.find((c) => c.key === k)!.label;
const text = (v: number | undefined) => String(v ?? '');

export function RulesDialog({ onClose }: { onClose: () => void }) {
  const design = useStore((s) => s.design);
  const now = design.takeoff!;
  // the counts belong to the code: entries of one code for other projects, voltages or duties share them
  const types = design.towers.filter((t, i, all) => all.findIndex((q) => q.code === t.code) === i);
  const box = useRef<HTMLDivElement>(null);
  const first = useMemo(() => ({
    nums: Object.fromEntries(RULE_FIELDS.map((f) => [f.key, text(now[f.key])])) as Record<NumKey, string>,
    every: Object.fromEntries(EVERY_KEYS.map((k) => [k, text(now.every[k])])) as Record<string, string>,
    rows: types.map((t) => ({ code: t.code, ...Object.fromEntries(SET_KEYS.map((k) => [k, text(now.sets[t.code]?.[k])])) }) as Record<string, string>),
    hang: now.spacerAtSuspension,
  }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [d, setD] = useState(first);
  const [tried, setTried] = useState(0);

  const { next, errors } = useMemo(() => {
    const errors: Record<string, string> = {};
    const rules = { ...now, spacerAtSuspension: d.hang, sets: { ...now.sets }, every: {} } as TakeoffRules;
    for (const f of RULE_FIELDS) {
      const v = readNum(d.nums[f.key], f.min, f.max);
      if (v == null || (f.whole && !Number.isInteger(v))) errors[f.key] = `Enter ${f.whole ? 'a whole number' : 'a number'} from ${f.min} to ${f.max}`;
      else rules[f.key] = v;
    }
    const count = (s: string, key: string) => {
      const v = readNum(s, 0, 999);
      if (v === null || (v !== undefined && !Number.isInteger(v))) errors[key] = 'Enter whole numbers from 0 to 999';
      return v ?? undefined;
    };
    for (const k of EVERY_KEYS) { const v = count(d.every[k], k); if (v != null) rules.every[k] = v; }
    types.forEach((t, i) => {
      const r = d.rows[i];
      const set: Record<string, number> = {};
      for (const k of SET_KEYS) { const v = count(r[k], `${i}.${k}`); if (v != null) set[k] = v; }
      if (Object.keys(set).length) rules.sets[t.code] = set; else delete rules.sets[t.code];
    });
    return { next: { ...design, takeoff: rules }, errors };
  }, [d, design, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const wrong = Object.keys(errors).length > 0;
  const changed = JSON.stringify(d) !== JSON.stringify(first);
  useEffect(() => { if (tried) box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [tried]);

  const save = () => {
    if (wrong) return setTried((n) => n + 1);
    if (changed) useStore.getState().setDesign(next);
    onClose();
  };
  const leave = () => { if (!changed || confirm('Close without saving the changes?')) onClose(); };
  const toTypes = () => { if (!changed || confirm('Close without saving the changes?')) { onClose(); openCriteria('towers'); } };
  const bad = (k: string) => (tried ? errors[k] : undefined);
  const setRow = (i: number, k: string, v: string) => setD({ ...d, rows: d.rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)) });

  return createPortal(
    <Modal label="Quantity rules" className="line-settings" onClose={leave}>
      <div className="info-head"><b>Quantity rules</b><button className="x" onClick={leave} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <div className="ls-body" ref={box}>
        <p className="muted small">These apply to every line of this project.</p>
        <h4><Icon name="lineAngle" /> Tower types</h4>
        <p className="muted small">
          A tower takes the type with the highest angle it is above. The counts are what "Fill in from tower type" puts in; they change nothing by themselves.
          The types and the angles are in the Design criteria.
        </p>
        <div className="info-actions cr-actions"><button onClick={toTypes}>Change the tower types</button></div>
        {design.towers.length > 0 ? (
          <div className="ls-scroll sl-scroll">
            <table>
              <thead><tr><th className="ls-name sl-name">Type</th><th className="r">Chosen above (°)</th>{SET_KEYS.map((k) => <th key={k}>{label(k)}</th>)}</tr></thead>
              <tbody onKeyDown={rowKeys}>
                {types.map((t, i) => (
                  <tr key={t.code}>
                    <th scope="row" className="ls-name sl-name">{t.code}</th>
                    <td className="r muted">{[...new Set(design.towers.filter((q) => q.code === t.code && q.over != null).map((q) => q.over))].join(' / ') || '–'}</td>
                    {SET_KEYS.map((k, c) => (
                      <td key={k}>
                        <input data-row={i} data-col={c} inputMode="decimal" maxLength={8} value={d.rows[i][k]} aria-invalid={!!bad(`${i}.${k}`)} title={bad(`${i}.${k}`)}
                          aria-label={`${label(k)}, ${t.code}`} onChange={(e) => setRow(i, k, e.target.value)} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="small">No tower types in this project yet.</p>}
        {tried > 0 && Object.entries(errors).filter(([k]) => /^\d+\./.test(k)).map(([k, e]) => <p key={k} className="bad small">{types[parseInt(k)].code}: {e}</p>)}
        <h4>Every structure has</h4>
        <div className="ls-fields">
          {EVERY_KEYS.map((k) => (
            <label key={k}><span className="muted">{label(k)}</span>
              <input inputMode="numeric" maxLength={3} value={d.every[k]} aria-invalid={!!bad(k)} onChange={(e) => setD({ ...d, every: { ...d.every, [k]: e.target.value } })} />
              {bad(k) && <span className="bad">{bad(k)}</span>}
            </label>
          ))}
        </div>
        {GROUPS.map((g) => (
          <div key={g.title}>
            <h4><Icon name={g.icon} /> {g.title}</h4>
            {g.note && <p className="muted small">{g.note}</p>}
            <div className="ls-fields">
              {g.fields.map(([k, name]) => (
                <label key={k}><span className="muted">{name}</span>
                  <input inputMode="decimal" maxLength={12} value={d.nums[k]} aria-invalid={!!bad(k)} onChange={(e) => setD({ ...d, nums: { ...d.nums, [k]: e.target.value } })} />
                  {bad(k) && <span className="bad">{bad(k)}</span>}
                </label>
              ))}
            </div>
            {g.title === 'Spacers' && (
              <label className="q-check"><input type="checkbox" checked={d.hang} onChange={(e) => setD({ ...d, hang: e.target.checked })} /> Count jumper spacers at suspension towers too</label>
            )}
          </div>
        ))}
      </div>
      <div className="info-actions imp-actions">
        {tried > 0 && wrong && <span className="bad small" role="alert">Correct the marked values to save</span>}
        <button className="primary" onClick={save}>Save</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </Modal>, document.body);
}
