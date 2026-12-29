import { useEffect, useRef, useState } from 'react';
import { VOLTAGES, VoltageId } from '../catalog/voltages';
import type { LineDesign } from '../core/lineDesign';
import { MAX_TOWERS, TOWER_COLS as COLS, towerDraft, TowerDraft, TowerErrors } from './towerDraft';
import './lineSettings.css';
import { Icon } from './Icons';

// The tower types of a project and what each may carry, as a table in the Design criteria.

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
    const r = towerDraft();
    setAdded(r.id);
    onRows([...rows, r]);
  };
  return (
    <>
      <p className="muted small">
        A structure belongs to the longest code its type code starts with: SC-C-BT belongs to SC-C.
        Rows with the same code need another voltage, project or duty. If several fit a structure, choose one in its Properties.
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
  const name = [r.code.trim() || `row ${i + 1}`, r.project.trim(), ...COLS.flatMap((c) => (r[c.key] && c.options?.find(([v]) => v === r[c.key])?.[1]) || [])].filter(Boolean).join(', ');
  return (
    <>
      <tr>
        {COLS.map((c, k) => (
          <td key={c.key} className={c.key === 'code' ? 'ls-name' : undefined}>
            {c.options ? (
              <select className="crs-select" aria-label={`${c.title}, ${name}`} value={r[c.key]} onChange={(e) => onChange({ ...r, [c.key]: e.target.value })}>
                {c.options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                {/* a lower voltage can come from a file */}
                {!c.options.some(([v]) => v === r[c.key]) && <option value={r[c.key]}>{VOLTAGES[r[c.key] as VoltageId]?.label ?? r[c.key]}</option>}
              </select>
            ) : (
              <input
                data-row={i} data-col={k} autoFocus={focus && k === 0} className={c.max ? 'wide' : undefined}
                inputMode={c.max ? 'text' : 'decimal'} maxLength={c.max ?? 12}
                aria-label={`${c.title}, ${name}`} aria-invalid={!!errors?.[c.key]} value={r[c.key]}
                onChange={(e) => onChange({ ...r, [c.key]: e.target.value })}
              />
            )}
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
