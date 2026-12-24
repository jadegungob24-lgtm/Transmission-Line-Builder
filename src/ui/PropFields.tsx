import { useEffect, useMemo, useState } from 'react';
import { roadsByStructure } from '../core/roads';
import { structureTag, useStore } from '../core/store';
import type { Span, Structure } from '../core/types';
import type { WireConstants } from '../core/lineDesign';
import { cellText, Col, COL_BY_ID, Row } from './schedule/columns';
import { planEdits, savePlan } from './schedule/edits';
import { readNum } from './readNum';

// Fields of the Properties panel that are typed in place. They follow the rules of the same
// column in the tower schedule, for one structure or for all the selected ones together.

const SEVERAL = 'Several values';

function useRows(ids: string[]): Row[] {
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const design = useStore((s) => s.design);
  const crs = useStore((s) => s.crs);
  return useMemo(() => {
    const all = { structures, spans, design, crs, roads: roadsByStructure({}) };
    return ids.flatMap((id) => (structures[id] ? [new Row(structures[id], null, '', true, all)] : []));
  }, [ids, structures, spans, design, crs]);
}

/** One field. `staged` = part of the panel's own edit, saved with its Save button. */
export function CellField({ ids, col: id, label, staged }: { ids: string[]; col: string; label?: string; staged?: boolean }) {
  const col = COL_BY_ID[id];
  const rows = useRows(ids);
  const can = rows.filter((r) => !col.edit!.off?.(r));
  if (!can.length) return null;
  return <Field key={ids.join()} col={col} rows={can} label={label ?? col.label} staged={staged} />;
}

function Field({ col, rows, label, staged }: { col: Col; rows: Row[]; label: string; staged?: boolean }) {
  const from = col.edit!.from(rows[0]);
  const same = rows.every((r) => col.edit!.from(r) === from);
  const now = same ? from : '';
  const [text, setText] = useState(now);
  const [why, setWhy] = useState<string | null>(null);
  useEffect(() => { setText(now); setWhy(null); }, [now, same]);
  const auto = same && col.edit!.auto?.(rows[0]) && rows.every((r) => cellText(col, r) === cellText(col, rows[0]));

  const save = async (v: string) => {
    if (v === now) return setWhy(null);
    if (staged) {
      const r = col.edit!.read(rows[0].st, v);
      if ('error' in r) return setWhy(r.error);
      if ('patch' in r) useStore.getState().patchStructure(rows[0].id, r.patch);
      return setWhy(null);
    }
    const p = await planEdits(rows.map((r) => ({ id: r.id, col: col.id, text: v })));
    // all of them or none: half a change to a group is hard to see
    if (p.refused.length) {
      const st = useStore.getState().structures[p.refused[0].id];
      return setWhy(rows.length > 1 ? `${structureTag(st)}: ${p.refused[0].why}. Nothing was changed` : p.refused[0].why);
    }
    savePlan(p);
    setWhy(null);
  };
  const options = col.edit!.options && shared(rows.map((r) => col.edit!.options!(r)));
  return (
    <>
      <label className={`row pf${options || col.width > 150 ? ' wide' : ''}`} title={col.title}>
        <span className="muted">{label}</span>
        {options ? (
          <select value={same ? from : ''} onChange={(e) => void save(e.target.value)}>
            {!same && <option value="" disabled>{SEVERAL}</option>}
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        ) : (
          <input
            value={text} inputMode={col.num ? 'decimal' : 'text'} className={col.num ? 'r' : ''} aria-invalid={!!why}
            placeholder={!same ? 'Several' : auto ? cellText(col, rows[0]) : ''}
            onChange={(e) => setText(e.target.value)} onBlur={() => void save(text)}
            onKeyDown={(e) => { if (e.key === 'Enter') void save(text); if (e.key === 'Escape' && text !== now) { e.stopPropagation(); setText(now); setWhy(null); } }}
          />
        )}
      </label>
      {why && <p className="bad small" role="alert">{why}</p>}
    </>
  );
}
/** The choices all of them have. */
const shared = (lists: { value: string; label: string }[][]) => lists[0].filter((o) => lists.every((l) => l.some((q) => q.value === o.value)));

// ------------------------------------------------------------------ several spans

const CONSTANTS: { key: keyof WireConstants; label: string }[] = [
  { key: 'C', label: 'Conductor constant (m)' }, { key: 'gwC', label: 'OPGW constant (m)' },
  { key: 'hotC', label: 'Conductor, hot (m)' }, { key: 'hotGwC', label: 'OPGW, hot (m)' },
  { key: 'coldC', label: 'Conductor, cold (m)' }, { key: 'coldGwC', label: 'OPGW, cold (m)' },
  { key: 'windC', label: 'Conductor, with wind (m)' }, { key: 'windGwC', label: 'OPGW, with wind (m)' },
];
/** The wire constants of several spans at once. */
export function SpanFields({ ids }: { ids: string[] }) {
  const spans = useStore((s) => s.spans);
  const list = ids.flatMap((id) => spans[id] ?? []);
  if (!list.length) return null;
  return (
    <>
      {CONSTANTS.map((c) => <SpanField key={`${c.key}|${ids.join()}`} list={list} at={c.key} label={c.label} />)}
      <p className="muted small">Catenary constant H/w of these spans only. Empty = the line&apos;s value.</p>
    </>
  );
}
function SpanField({ list, at, label }: { list: Span[]; at: keyof WireConstants; label: string }) {
  const v = list[0][at];
  const same = list.every((s) => s[at] === v);
  const now = same && v != null ? String(v) : '';
  const [text, setText] = useState(now);
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(now); setBad(false); }, [now, same]);
  const save = () => {
    if (text.trim() === now) return setBad(false);
    const n = readNum(text, 50, 20000);
    setBad(n === null);
    if (n === null) return;
    const { spans } = useStore.getState();
    useStore.setState({ spans: { ...spans, ...Object.fromEntries(list.map((s) => [s.id, { ...spans[s.id], [at]: n }])) } });
  };
  return (
    <>
      <label className="row pf"><span className="muted">{label}</span>
        <input
          className="r" inputMode="decimal" maxLength={12} value={text} placeholder={same ? 'As line' : 'Several'} aria-invalid={bad}
          onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape' && text !== now) { e.stopPropagation(); setText(now); setBad(false); } }}
        />
      </label>
      {bad && <p className="bad small" role="alert">Enter a constant from 50 to 20000 m</p>}
    </>
  );
}

export const listed = (st: Structure) => !!st.list && Object.values(st.list).some((v) => v != null);
export const PropKey = () => <p className="prop-key small muted"><i className="k-type" />Typed <i className="k-calc" />Calculated</p>;
