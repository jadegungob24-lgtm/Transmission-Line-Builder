import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { structureTag, useStore } from '../core/store';
import { HW_COLUMNS, spanOwners, stationsOf, structureLines, tensionStrings } from '../core/structureList';
import type { ListDetails, Structure } from '../core/types';
import { chainage } from '../network/profile';
import { Modal } from './Modal';
import { readNum } from './StructureDetails';
import './lineSettings.css';
import './structureList.css';
import { Icon } from './Icons';

// What the Structure List says about each structure that the drawing does not show:
// extensions, soil, remarks and hardware counts. Nothing is changed until Save.

type RowDraft = Record<string, string>;
type RowErrors = Record<string, string>;
interface Col { key: string; label: string; max: number; width?: 'mid' | 'long'; hw?: boolean; span?: boolean }

const LEGS = ['legA', 'legB', 'legC', 'legD'];
const COLS: Col[] = [
  { key: 'body', label: 'Body extension', max: 30, width: 'mid' },
  ...LEGS.map((key, i) => ({ key, label: `Leg ${'ABCD'[i]}`, max: 20 })),
  { key: 'soil', label: 'Soil class', max: 20 },
  { key: 'remarks', label: 'Remarks', max: 200, width: 'long' },
  ...HW_COLUMNS.map((c) => ({ key: c.key, label: c.label, max: 3, hw: true, span: c.span })),
];

const draftOf = ({ list }: Structure): RowDraft => ({
  body: list?.body ?? '', soil: list?.soil ?? '', remarks: list?.remarks ?? '',
  ...Object.fromEntries(LEGS.map((k, i) => [k, list?.legs?.[i] ?? ''])),
  ...Object.fromEntries(HW_COLUMNS.map((c) => [c.key, String(list?.hw?.[c.key] ?? '')])),
});

/** Check a row: the details to save (`null` = nothing changed) and what is wrong, field by field. */
function readRow(st: Structure, d: RowDraft): { patch: Partial<Structure> | null; errors: RowErrors } {
  const was = draftOf(st);
  const errors: RowErrors = {};
  const changed = COLS.filter((c) => d[c.key].trim() !== was[c.key]);
  if (!changed.length) return { patch: null, errors };
  const hw = { ...st.list?.hw };
  for (const c of changed) {
    if (!c.hw) continue;
    const n = readNum(d[c.key], 0, 999);
    if (n === null || (n !== undefined && !Number.isInteger(n))) errors[c.key] = 'enter a whole number from 0 to 999';
    else if (n === undefined) delete hw[c.key];
    else hw[c.key] = n;
  }
  const word = (k: string) => d[k].trim() || undefined;
  const legs = LEGS.map((k) => d[k].trim()) as NonNullable<ListDetails['legs']>;
  const list: ListDetails = {
    body: word('body'), legs: legs.some(Boolean) ? legs : undefined, soil: word('soil'), remarks: word('remarks'),
    hw: Object.keys(hw).length ? hw : undefined,
  };
  return { patch: { list: Object.values(list).some((v) => v != null) ? list : undefined }, errors };
}

function readRows(structures: Record<string, Structure>, rows: Record<string, RowDraft>) {
  const patches: Record<string, Partial<Structure>> = {};
  const errors: Record<string, RowErrors> = {};
  for (const [id, d] of Object.entries(rows)) {
    if (!structures[id]) continue;
    const { patch, errors: found } = readRow(structures[id], d);
    if (Object.keys(found).length) errors[id] = found;
    if (patch) patches[id] = patch;
  }
  return { patches, errors };
}

/** Apply at once. An open info-panel edit takes the same values as saved (see LineSettings). */
export function applyNow(patches: Record<string, Partial<Structure>>) {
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

const ListRow = memo(function ListRow({ st, x, i, d, spanAhead, tension, errors, onChange }: {
  st: Structure; x: number; i: number; d: RowDraft; spanAhead: boolean; tension: number | null; errors?: RowErrors;
  onChange: (id: string, key: string, v: string) => void;
}) {
  const tag = structureTag(st);
  return (
    <>
      <tr>
        <th scope="row" className="ls-name sl-name" title={tag}>{tag}</th>
        <td className="r muted">{chainage(x)}</td>
        {COLS.map((c, k) => {
          const off = !!c.span && !spanAhead;
          return (
            <td key={c.key}>
              <input
                data-row={i} data-col={k} className={c.width ?? (c.hw ? undefined : 'word')} inputMode={c.hw ? 'numeric' : 'text'} maxLength={c.max}
                aria-label={`${c.label}, ${tag}`} aria-invalid={!!errors?.[c.key]} disabled={off}
                placeholder={c.key === 'tension' && tension != null ? String(tension) : undefined}
                value={off ? '' : d[c.key]} onChange={(e) => onChange(st.id, c.key, e.target.value)}
              />
            </td>
          );
        })}
      </tr>
      {errors && (
        <tr>
          <td colSpan={COLS.length + 2} className="ls-err bad">
            {COLS.filter((c) => errors[c.key]).map((c) => `${c.label}: ${errors[c.key]}`).join(' · ')}
          </td>
        </tr>
      )}
    </>
  );
});

export function StructureListDialog({ onClose }: { onClose: () => void }) {
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const crs = useStore((s) => s.crs);
  const box = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => structureLines(structures, spans), [structures, spans]);
  const [pick, setPick] = useState(0);
  const [rows, setRows] = useState<Record<string, RowDraft>>(() =>
    Object.fromEntries(lines.flat().map((id) => [id, draftOf(structures[id])])));
  /** How often Save found something wrong; errors show from the first time on. */
  const [tried, setTried] = useState(0);

  const line = Math.min(pick, lines.length - 1);
  const shown = useMemo(() => {
    const route = lines[line] ?? [];
    const xs = stationsOf(route, structures);
    const owners = spanOwners(lines, structures);
    return route.map((id, i) => ({ id, x: xs[i], spanAhead: i < route.length - 1 && owners.get(id) === line, tension: tensionStrings(structures[id], structures, spans) }))
      // a ring comes back to its first structure, which needs only one row
      .filter((r, i) => rows[r.id] && route.indexOf(r.id) === i);
  }, [lines, line, structures, spans, crs]); // eslint-disable-line react-hooks/exhaustive-deps
  const { patches, errors } = useMemo(() => readRows(structures, rows), [structures, rows]);
  const wrong = Object.keys(errors).length > 0;

  useEffect(() => { if (tried) box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [tried]);

  const onChange = useCallback((id: string, key: string, v: string) => setRows((r) => ({ ...r, [id]: { ...r[id], [key]: v } })), []);
  const save = () => {
    if (wrong) {
      // the mistake may be on a line that is not shown
      if (!shown.some((r) => errors[r.id])) setPick(Math.max(0, lines.findIndex((l) => l.some((id) => errors[id]))));
      return setTried((n) => n + 1);
    }
    if (Object.keys(patches).length) applyNow(patches);
    onClose();
  };
  // Esc or a click outside must not throw typed values away unasked
  const leave = () => {
    if ((!wrong && !Object.keys(patches).length) || confirm('Close without saving the changes?')) onClose();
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

  const nameOf = (id: string) => (structures[id] ? structureTag(structures[id]) : '');
  return (
    <Modal label="Structure list details" className="line-settings" onClose={leave}>
      <div className="info-head"><b>Structure list details</b><button className="x" onClick={leave} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <div className="ls-body" ref={box}>
        {lines.length > 1 && (
          <label className="sl-line">
            <span className="muted">Line</span>
            <select className="crs-select" value={line} onChange={(e) => setPick(Number(e.target.value))}>
              {lines.map((l, i) => <option key={i} value={i}>{nameOf(l[0])} to {nameOf(l[l.length - 1])}</option>)}
            </select>
          </label>
        )}
        <p className="muted small">
          These go into the Structure list. Empty fields stay blank there, except a tension string count shown in grey, which comes from the structure type.
          Vibration dampers are for the span after the structure. Up, down and Enter move between rows.
        </p>
        <div className="ls-scroll sl-scroll">
          <table>
            <thead>
              <tr>
                <th className="ls-name sl-name">Structure</th>
                <th className="r">Station</th>
                {COLS.map((c) => <th key={c.key}>{c.label}</th>)}
              </tr>
            </thead>
            <tbody onKeyDown={onKey}>
              {shown.map((r, i) => structures[r.id] && (
                <ListRow
                  key={r.id} st={structures[r.id]} x={r.x} i={i} d={rows[r.id]} spanAhead={r.spanAhead} tension={r.tension}
                  errors={tried ? errors[r.id] : undefined} onChange={onChange}
                />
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
