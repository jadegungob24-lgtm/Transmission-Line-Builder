import { memo } from 'react';
import type { Block, Cell, Report, Row } from '../../core/reports';
import { PlanDrawing, ProfileDrawing } from './Sketches';

// A report as it is printed. The preview is the same, with long tables cut off.

const text = (c: Cell) => (typeof c === 'string' ? c : c.text);

/** `max` = rows shown of each table; omitted = all. */
export const Paper = memo(function Paper({ report, max = Infinity }: { report: Report; max?: number }) {
  const blocks = report.blocks.filter((b) => b.only !== 'xlsx');
  const pages = blocks.filter((b) => b.kind === 'crossing').length;
  let page = 0;
  return (
    <div className="rep-doc">
      <h1>{report.title}</h1>
      {blocks.map((b, i) => (b.kind === 'crossing' && ++page > max ? null : <Part key={i} b={b} max={max} />))}
      {pages > max && <p className="rep-more">The first {max} of {pages} crossings are shown here. All of them are printed.</p>}
    </div>
  );
});

function Part({ b, max }: { b: Block; max: number }) {
  const head = <>{b.title && <h2>{b.title}</h2>}{b.note && <p className="rep-note">{b.note}</p>}</>;
  if (b.kind === 'text') return <section>{head}{b.lines.map((l) => <p key={l}>{l}</p>)}</section>;
  if (b.kind === 'facts') return <section>{head}<Facts rows={b.rows} /></section>;
  if (b.kind === 'crossing') {
    const { item } = b;
    return (
      <section className="rep-page">
        <h2>{item.title}</h2>
        <Facts rows={item.facts} />
        {typeof item.profile === 'string' ? <p className="rep-note">{item.profile}</p> : <ProfileDrawing p={item.profile} />}
        <PlanDrawing p={item.plan} />
        <h3>How it was worked out</h3>
        <ol>{item.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
      </section>
    );
  }
  if (!b.rows.length) return <section>{head}<p>{b.empty}</p></section>;
  return (
    <section>
      {head}
      <table>
        <thead><tr>{b.cols.map((c) => <th key={c.label} scope="col" className={c.right ? 'r' : undefined}>{c.label}</th>)}</tr></thead>
        {b.rows.slice(0, max).map((r, i) => <Line key={i} r={r} right={b.cols.map((c) => !!c.right)} />)}
      </table>
      {b.rows.length > max && <p className="rep-more">The first {max} of {b.rows.length.toLocaleString('en-US')} rows are shown here. All of them are printed and in the Excel file.</p>}
    </section>
  );
}

const Facts = ({ rows }: { rows: [string, Cell][] }) => <dl>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{text(v)}</dd></div>)}</dl>;

function Line({ r, right }: { r: Row; right: boolean[] }) {
  return (
    <tbody className={r.tone}>
      <tr>{r.cells.map((c, i) => <td key={i} className={right[i] ? 'r' : undefined}>{text(c)}</td>)}</tr>
      {(r.note || !!r.steps?.length) && (
        <tr className="rep-how"><td colSpan={r.cells.length}>{r.note}{!!r.steps?.length && <ol>{r.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}</td></tr>
      )}
    </tbody>
  );
}
