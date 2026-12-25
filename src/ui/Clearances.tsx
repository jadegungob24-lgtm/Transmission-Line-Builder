import { useState } from 'react';
import { RefTable, SourceId, SOURCES, Source, STANDARDS, StandardId } from '../catalog/clearances';
import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { clearanceTarget, gapNeed, LAND_USE_LABEL, LAND_USES, useClearance } from '../core/lineDesign';
import { useStore } from '../core/store';
import { setLayout } from './layout';
import { Modal } from './Modal';
import './clearances.css';
import { Icon } from './Icons';

// The printed clearances of NGCP and PEC side by side with what this project checks, each
// with the document and page it comes from. Only for looking up: nothing is changed here.

const cell = (v: number | string | null) => (v == null ? '–' : typeof v === 'number' ? v.toFixed(2) : v);
const ids = Object.keys(VOLTAGES) as VoltageId[];

function SourceLink({ id }: { id: SourceId }) {
  const s: Source = SOURCES[id];
  return s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a> : <span>{s.title}</span>;
}

function Table({ corner, cols, rows, label }: Pick<RefTable, 'corner' | 'cols' | 'rows'> & { label: string }) {
  return (
    <div className="cl-scroll" role="region" aria-label={label} tabIndex={0}>
      <table>
        <thead><tr><th scope="col">{corner}</th>{cols.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.name}><th scope="row">{r.name}</th>{r.cells.map((v, i) => <td key={cols[i]}>{cell(v)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function Clearances() {
  const [std, setStd] = useState<StandardId>('ngcp');
  const { standard } = useStore((s) => s.design);
  const close = () => setLayout({ clearances: false });
  const project = [
    { name: 'General', cells: ids.map((v) => clearanceTarget(v)) },
    ...LAND_USES.map((u) => ({ name: LAND_USE_LABEL[u], cells: ids.map((v) => useClearance(v, u)) })).filter((r) => r.cells.some((c) => c != null)),
  ];
  const gaps = [
    ...ids.map((q) => ({ name: VOLTAGES[q].label, other: { kv: VOLTAGES[q].kv, gw: false, comm: false } })),
    { name: 'Shield wire or OPGW', other: { kv: 0, gw: true, comm: false } }, { name: 'Communication line', other: { kv: 0, gw: false, comm: true } },
  ].map((r) => ({ name: r.name, cells: ids.map((v) => gapNeed({ kv: VOLTAGES[v].kv, gw: false }, r.other)?.m ?? null) }));
  const row = [
    { name: 'Total width', cells: ids.map((v) => VOLTAGES[v].rowHalfWidthM * 2) },
    { name: 'Each side of the centerline', cells: ids.map((v) => VOLTAGES[v].rowHalfWidthM) },
  ];
  const cols = ids.map((v) => VOLTAGES[v].label.replace(' kV', ''));
  return (
    <Modal label="Clearance tables" className="clearances" onClose={close}>
      <div className="info-head"><b>Clearance tables</b><button className="x" onClick={close} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <div className="cl-body">
        <p className="muted small">All values in metres, voltages in kV. For looking up: the checks use the values in Design criteria and Line settings. NGCP asks new lines to follow its own standard; PEC is the code minimum.</p>
        <div className="cl-pick" role="group" aria-label="Standard to show">
          {(Object.keys(STANDARDS) as StandardId[]).map((k) => <button key={k} aria-pressed={std === k} onClick={() => setStd(k)}>{STANDARDS[k].label}</button>)}
        </div>
        {STANDARDS[std].tables.map((t: RefTable) => (
          <section key={t.id}>
            <h4>{t.title}</h4>
            <Table corner={t.corner} cols={t.cols} rows={t.rows} label={t.title} />
            <p className="small">Source: <SourceLink id={t.from} />. {t.cite}.</p>
            {t.notes?.map((n) => <p key={n} className="muted small">{n}</p>)}
          </section>
        ))}
        <section>
          <h4>Right-of-way width</h4>
          <Table corner="Width" cols={cols} rows={row} label="Right-of-way width" />
          <p className="small">Source, 69 kV and up: NGCP Circular No. 2010-17, as quoted in <SourceLink id="edd" />, p. 2.</p>
          <p className="small">Source, 13.8 and 34.5 kV: <SourceLink id="row" />, p. 9. No NGCP value was found, so these are the widths it quotes from India for 11 and 33 kV.</p>
        </section>
        <section>
          <h4>This project checks with</h4>
          <Table corner="Ground clearance" cols={cols} rows={project} label="Ground clearance this project checks with" />
          <Table corner="Gap to a crossing line" cols={cols} rows={gaps} label="Gap to crossing lines this project checks with" />
          <p className="small">From: {standard ? `${STANDARDS[standard].label}, chosen in Design criteria` : 'this project\'s own values. They can be lower than the standards above'}.</p>
          <p className="muted small">Change this in Project, Design criteria; clearances by land use are in Line settings. General is for ground without a marked land use; a dash uses it too. In the crossing gaps, a dash is not checked.</p>
        </section>
        <section>
          <h4>Documents</h4>
          <ul className="cl-docs">{(Object.values(SOURCES) as Source[]).map((s) => <li key={s.id}><SourceLink id={s.id as SourceId} /><span className="muted small">{s.note}</span></li>)}</ul>
          <p className="muted small">Links open in Google Drive for people the owner has given access. The others are not linked: ask the design office for a copy.</p>
        </section>
      </div>
    </Modal>
  );
}
