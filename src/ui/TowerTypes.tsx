import { useEffect, useRef, useState } from 'react';
import { LineDesign, TOWER_LIMITS, TowerType } from '../core/lineDesign';
import { plain } from '../network/loadSpans';
import { readNum } from './StructureDetails';
import './lineSettings.css';
import { Icon } from './Icons';

// The tower types of a project and what each may carry, as a table in the Line settings.

type TowerKey = 'code' | 'config' | 'use' | (typeof TOWER_LIMITS)[number];
/** What is typed in a row; empty = no limit. */
export type TowerDraft = Record<TowerKey, string> & { id: number };
export type TowerErrors = Partial<Record<TowerKey, string>>;

const MAX_TOWERS = 40;
/** `max` = longest text; columns without it are numbers. */
const COLS: { key: TowerKey; label: string; title: string; max?: number }[] = [
  { key: 'code', label: 'Code', title: 'Start of the type codes it covers', max: 20 },
  { key: 'config', label: 'Configuration', title: 'Configuration', max: 30 },
  { key: 'use', label: 'Use', title: 'Use', max: 30 },
  { key: 'over', label: 'Chosen above (°)', title: 'For the line quantities: chosen by itself where the line angle is above this (°)' },
  { key: 'angleMin', label: 'Angle min (°)', title: 'Smallest line angle (°)' },
  { key: 'angleMax', label: 'Angle max (°)', title: 'Largest line angle (°)' },
  { key: 'wind', label: 'Wind span (m)', title: 'Largest wind span (m)' },
  { key: 'weight', label: 'Weight, cond. (m)', title: 'Largest weight span, conductor (m)' },
  { key: 'weightGw', label: 'Weight, OPGW (m)', title: 'Largest weight span, OPGW (m)' },
  { key: 'uplift', label: 'Uplift, cond. (m)', title: 'Largest uplift, conductor (m, without a minus sign)' },
  { key: 'upliftGw', label: 'Uplift, OPGW (m)', title: 'Largest uplift, OPGW (m, without a minus sign)' },
];

let lastId = 0;
const draftOf = (t?: TowerType): TowerDraft =>
  ({ id: ++lastId, ...(Object.fromEntries(COLS.map((c) => [c.key, String(t?.[c.key] ?? '')])) as Record<TowerKey, string>) });
export const towerDrafts = (towers: TowerType[]) => towers.map((t) => draftOf(t));

const isBlank = (r: TowerDraft) => COLS.every((c) => !r[c.key].trim());

/** Check the rows. A row left wholly empty is dropped. */
export function readTowers(now: TowerType[], rows: TowerDraft[]): { towers: TowerType[]; errors: Record<number, TowerErrors>; changed: boolean } {
  const errors: Record<number, TowerErrors> = {};
  const towers: TowerType[] = [];
  const kept = rows.filter((r) => !isBlank(r));
  const used = new Map<string, number>();
  for (const r of kept) used.set(plain(r.code), (used.get(plain(r.code)) ?? 0) + 1);
  for (const r of kept) {
    const err: TowerErrors = {};
    const t: TowerType = { code: r.code.trim() };
    if (!t.code) err.code = 'Enter a code';
    else if (!plain(t.code)) err.code = 'Use letters A to Z or numbers';
    else if (used.get(plain(t.code))! > 1) err.code = `"${t.code}" is in the table more than once`;
    for (const k of ['config', 'use'] as const) if (r[k].trim()) t[k] = r[k].trim();
    for (const k of TOWER_LIMITS) {
      const n = readNum(r[k], 0, 10000);
      if (n === null) err[k] = 'Enter 0 to 10000';
      else if (n !== undefined) t[k] = n;
    }
    if (t.angleMin != null && t.angleMax != null && t.angleMin > t.angleMax) err.angleMin = 'Must not be more than the largest angle';
    if (Object.keys(err).length) errors[r.id] = err;
    towers.push(t);
  }
  const text = (list: TowerDraft[]) => JSON.stringify(list.map((r) => COLS.map((c) => r[c.key].trim())));
  return { towers, errors, changed: text(kept) !== text(towerDrafts(now)) };
}

/** Up, down and Enter move between the rows of a table whose inputs carry data-row and data-col. */
export function rowKeys(e: React.KeyboardEvent<HTMLElement>) {
  const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' || e.key === 'Enter' ? 1 : 0;
  if (!step || !(e.target instanceof HTMLInputElement)) return;
  e.preventDefault();
  const { row, col } = e.target.dataset;
  const to = e.currentTarget.querySelector<HTMLInputElement>(`input[data-row="${Number(row) + step}"][data-col="${col}"]`);
  to?.focus();
  to?.select();
}

export function TowerTypes({ rows, errors, weightAt, onRows, onWeightAt }: {
  rows: TowerDraft[]; errors: Record<number, TowerErrors>; weightAt: LineDesign['weightAt'];
  onRows: (rows: TowerDraft[]) => void; onWeightAt: (v: LineDesign['weightAt']) => void;
}) {
  const [added, setAdded] = useState(0);
  const addBtn = useRef<HTMLButtonElement>(null);
  const count = useRef(rows.length);
  // the button of a removed row takes the focus with it
  useEffect(() => {
    if (rows.length < count.current) addBtn.current?.focus();
    count.current = rows.length;
  }, [rows.length]);
  const add = () => {
    const r = draftOf();
    setAdded(r.id);
    onRows([...rows, r]);
  };
  return (
    <>
      <h4><Icon name="windSpan" /> Tower types</h4>
      <p className="muted small">
        A structure belongs to the longest code its type code starts with: SC-C-BT belongs to SC-C.
        Empty = no limit, except that any uplift is pointed out until an uplift limit is set.
        Uplift is looked for hot, cold and with wind, and on each side of a tension structure.
      </p>
      {rows.length > 0 && (
        <div className="ls-scroll">
          <table>
            <thead>
              <tr>
                {COLS.map((c) => <th key={c.key} className={c.key === 'code' ? 'ls-name' : undefined} title={c.title}>{c.label}</th>)}
                <th aria-label="Remove" />
              </tr>
            </thead>
            <tbody onKeyDown={rowKeys}>
              {rows.map((r, i) => (
                <TowerRow
                  key={r.id} r={r} i={i} errors={errors[r.id]} focus={r.id === added}
                  onChange={(next) => onRows(rows.map((q) => (q.id === r.id ? next : q)))}
                  onRemove={() => onRows(rows.filter((q) => q.id !== r.id))}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="ls-towers">
        <div className="info-actions">
          <button ref={addBtn} onClick={add} disabled={rows.length >= MAX_TOWERS}>Add tower type</button>
          {rows.length >= MAX_TOWERS && <span className="muted small">{MAX_TOWERS} types at most</span>}
        </div>
        <label>
          <span className="muted">Weight span limits apply to</span>
          <select value={weightAt} onChange={(e) => onWeightAt(e.target.value as LineDesign['weightAt'])}>
            <option value="both">Hot and cold</option>
            <option value="all">Hot, cold and with wind</option>
            <option value="hot">Hot only</option>
            <option value="cold">Cold only</option>
          </select>
        </label>
      </div>
    </>
  );
}

function TowerRow({ r, i, errors, focus, onChange, onRemove }: {
  r: TowerDraft; i: number; errors?: TowerErrors; focus: boolean; onChange: (r: TowerDraft) => void; onRemove: () => void;
}) {
  const name = r.code.trim() || `row ${i + 1}`;
  return (
    <>
      <tr>
        {COLS.map((c, k) => (
          <td key={c.key} className={c.key === 'code' ? 'ls-name' : undefined}>
            <input
              data-row={i} data-col={k} autoFocus={focus && k === 0} className={c.max ? 'wide' : undefined}
              inputMode={c.max ? 'text' : 'decimal'} maxLength={c.max ?? 12}
              aria-label={`${c.title}, ${name}`} aria-invalid={!!errors?.[c.key]} value={r[c.key]}
              onChange={(e) => onChange({ ...r, [c.key]: e.target.value })}
            />
          </td>
        ))}
        <td><button className="proj-icon danger" onClick={onRemove} title="Remove" aria-label={`Remove ${name}`}><Icon name="close" /></button></td>
      </tr>
      {errors && (
        <tr>
          <td colSpan={COLS.length + 1} className="ls-err bad">
            {COLS.filter((c) => errors[c.key]).map((c) => `${c.label.replace(/ \((m|°)\)$/, '')}: ${errors[c.key]}`).join(' · ')}
          </td>
        </tr>
      )}
    </>
  );
}
