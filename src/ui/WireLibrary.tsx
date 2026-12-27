import { useEffect, useMemo, useRef, useState } from 'react';
import { VoltageId, VOLTAGES } from '../catalog/voltages';
import { bundleOf, conductorName, LibraryWire, WireChoice } from '../core/criteria';
import type { LineDesign } from '../core/lineDesign';
import { useStore } from '../core/store';
import { Added, addWires, MAX_WIRE_NAME, MAX_WIRES, NewWire, readWireFile, sagWires, sameWire, wireFile } from '../core/wires';
import { setLayout } from './layout';
import { Modal } from './Modal';
import { readNum } from './readNum';
import { rowKeys } from './TowerTypes';
import { editRow, LibraryDraft, LibraryErrors, readRows, rowNumbers, WIRE_COLUMNS, wireRow } from './wireDraft';
import './lineSettings.css';
import './wireLibrary.css';
import { Icon } from './Icons';

// The wires of a project with the data sheet each was taken from, and which one every voltage
// uses. Nothing is changed until Save. The list starts empty: the app never brings wires of its own.

type Kind = LibraryWire['kind'];
type ChoiceText = Record<Kind | 'bundle', string>;
const KIND_NAME: Record<Kind, string> = { cond: 'Conductor', gw: 'OPGW or shield wire' };
const IDS = Object.keys(VOLTAGES) as VoltageId[];
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const close = () => setLayout({ dialog: null });

/** What was added, in words. */
function said(a: Added, left = 0): string {
  return [
    a.wires.length ? `Added ${count(a.wires.length, 'wire')}.` : 'No wires were added.',
    a.same ? `${count(a.same, 'wire')} ${a.same === 1 ? 'was' : 'were'} already in the list.` : '',
    ...a.renamed.map((r) => `"${r.from}" is already in the list with other data, so the added one is called "${r.to}".`),
    a.full ? `${count(a.full, 'wire')} did not fit: ${MAX_WIRES} is the most.` : '',
    left ? `${count(left, 'entry').replace('entrys', 'entries')} could not be read and ${left === 1 ? 'was' : 'were'} left out.` : '',
    a.wires.some((w) => !w.name) ? 'Give the wires without a name one.' : '',
  ].filter(Boolean).join(' ');
}

export function WireLibrary() {
  const design = useStore((s) => s.design);
  const spans = useStore((s) => s.spans);
  const box = useRef<HTMLDivElement>(null);
  const addBtn = useRef<HTMLButtonElement>(null);
  const volts = useMemo(() => {
    const on = new Set<string>([...Object.values(spans).map((s) => s.voltage), ...Object.keys(design.wires), ...Object.keys(design.wireOf ?? {})]);
    return IDS.filter((v) => on.has(v));
  }, [spans, design]);
  const [first] = useState(() => ({
    rows: (design.library ?? []).map((w) => wireRow(w)),
    choices: Object.fromEntries(IDS.map((v) => {
      const c = design.wireOf?.[v];
      return [v, { cond: c?.cond ?? '', gw: c?.gw ?? '', bundle: String(c?.bundle ?? '') }];
    })) as Record<VoltageId, ChoiceText>,
  }));
  const [rows, setRows] = useState(first.rows);
  const [choices, setChoices] = useState(first.choices);
  const [focus, setFocus] = useState('');
  const [note, setNote] = useState<{ text: string; bad?: true } | null>(null);
  /** How often Save found something wrong; errors show from the first time on. */
  const [tried, setTried] = useState(0);
  // a file is read a moment after it was chosen: it goes to the rows as they are then
  const now = useRef(rows);
  now.current = rows;

  const usedBy = (id: string) => IDS.filter((v) => choices[v].cond === id || choices[v].gw === id);
  const { library, errors, wireOf, badBundle } = useMemo(() => {
    const read = readRows(rows, new Set(Object.values(choices).flatMap((c) => [c.cond, c.gw].filter(Boolean))));
    const of: Partial<Record<VoltageId, WireChoice>> = {};
    const bad = new Set<VoltageId>();
    for (const v of IDS) {
      const c = choices[v];
      const n = readNum(c.bundle, 1, 12);
      if (n === null || (n != null && !Number.isInteger(n))) bad.add(v);
      const one: WireChoice = { ...(c.cond && { cond: c.cond }), ...(c.gw && { gw: c.gw }), ...(n != null && { bundle: n }) };
      if (Object.keys(one).length) of[v] = one;
    }
    return { ...read, wireOf: of, badBundle: bad };
  }, [rows, choices]);
  const wrongRows = Object.keys(errors).length > 0;
  const wrong = wrongRows || badBundle.size > 0;
  const plainRows = (list: LibraryDraft[]) => list.map(({ unchecked: _u, ...r }) => r);
  const changed = JSON.stringify([plainRows(rows), choices]) !== JSON.stringify([plainRows(first.rows), first.choices]);

  useEffect(() => { if (tried) box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [tried]);

  const save = () => {
    if (wrong) return setTried((n) => n + 1);
    if (changed) {
      const { library: _l, wireOf: _w, ...rest } = useStore.getState().design;
      const next: LineDesign = { ...rest, ...(library.length ? { library } : {}), ...(Object.keys(wireOf).length ? { wireOf } : {}) };
      useStore.getState().setDesign(next);
    }
    close();
  };
  const leave = () => { if (!changed || confirm('Close without saving the changes?')) close(); };

  const add = () => {
    const r = wireRow();
    setFocus(r.id);
    setRows([...rows, r]);
  };
  const remove = (r: LibraryDraft) => {
    const by = usedBy(r.id);
    if (by.length && !confirm(`${r.name.trim() || 'This wire'} is used for ${by.map((v) => VOLTAGES[v].label).join(', ')}. Remove it anyway?`)) return;
    if (by.length) {
      setChoices(Object.fromEntries(IDS.map((v) => {
        const c = choices[v];
        return [v, { ...c, cond: c.cond === r.id ? '' : c.cond, gw: c.gw === r.id ? '' : c.gw }];
      })) as Record<VoltageId, ChoiceText>);
    }
    setRows(rows.filter((q) => q.id !== r.id));
    // the button pressed goes away with the row
    addBtn.current?.focus();
  };
  const take = (wires: NewWire[], left = 0, same?: typeof sameWire) => {
    const got = addWires(now.current.map((r) => ({ name: r.name, kind: r.kind, ...rowNumbers(r) })), wires, same);
    setFocus(got.wires.find((w) => !w.name)?.id ?? '');
    setRows([...now.current, ...got.wires.map((w) => wireRow(w))]);
    setNote({ text: said(got, left) });
  };
  const fromSag = sagWires(design);
  const importFile = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      const got = f.size > 1000000 ? { error: 'The file is larger than 1 MB.' } : readWireFile(await f.text().catch(() => ''));
      if ('error' in got) setNote({ text: `${f.name}: ${got.error}`, bad: true });
      else take(got.wires, got.left);
    };
    input.click();
  };
  const exportFile = () => {
    if (wrongRows) { setNote({ text: 'Correct the marked wires to export the list.', bad: true }); return setTried((n) => n + 1); }
    const a = document.createElement('a');
    const url = URL.createObjectURL(new Blob([wireFile(library)], { type: 'application/json' }));
    a.href = url;
    a.download = 'Wire list.json';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const pick = (v: VoltageId, p: Partial<ChoiceText>) => setChoices({ ...choices, [v]: { ...choices[v], ...p } });
  const wireSelect = (v: VoltageId, kind: Kind) => {
    const list = rows.filter((r) => r.kind === kind);
    return (
      <select aria-label={`${KIND_NAME[kind]}, ${VOLTAGES[v].label}`} value={choices[v][kind]} disabled={!list.length} title={list.length ? undefined : 'Add a wire of this kind first'} onChange={(e) => pick(v, { [kind]: e.target.value })}>
        <option value="">Not chosen</option>
        {list.map((r) => <option key={r.id} value={r.id}>{r.name.trim() || 'Wire without a name'}</option>)}
      </select>
    );
  };

  return (
    <Modal label="Wire library" className="line-settings wire-library" onClose={leave}>
      <div className="info-head"><b>Wire library</b><button className="x" onClick={leave} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <div className="ls-body" ref={box}>
        <h4>Wires</h4>
        <p className="muted small">Take every number from the maker's data sheet. Changing a number removes the checked mark of that wire.</p>
        {rows.length > 0 ? (
          <div className="ls-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col" className="ls-name">Name</th>
                  <th scope="col">Kind</th>
                  {WIRE_COLUMNS.map((c) => <th key={c.key} scope="col" title={c.title}>{c.label}</th>)}
                  <th aria-label="Remove" />
                </tr>
              </thead>
              <tbody onKeyDown={rowKeys}>
                {rows.map((r, i) => (
                  <WireRow
                    key={r.id} r={r} i={i} errors={tried ? errors[r.id] : undefined} focus={r.id === focus} used={usedBy(r.id)}
                    onChange={(next) => setRows(rows.map((q) => (q.id === r.id ? next : q)))} onRemove={() => remove(r)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="small">No wires yet. Add one, take them from the sag calculation, or import a wire list.</p>}
        <div className="info-actions wl-tools">
          <button ref={addBtn} onClick={add} disabled={rows.length >= MAX_WIRES} title={rows.length >= MAX_WIRES ? `${MAX_WIRES} wires at most` : undefined}>Add a wire</button>
          <button onClick={() => take(fromSag, 0, sameWire)} disabled={!fromSag.length} title={fromSag.length ? 'The wire data typed in Line settings, Sag from tension' : 'No sag calculation has been saved in Line settings yet'}>Add the wires of the sag calculation</button>
          <button onClick={importFile}>Import a list</button>
          <button onClick={exportFile} disabled={!rows.length} title={rows.length ? 'Save these wires as a file for another project' : 'There are no wires to export'}>Export the list</button>
        </div>
        <div role="status">{note && <p className={`small wl-said${note.bad ? ' bad' : ''}`}>{note.text}</p>}</div>
        <h4>Wires of each voltage</h4>
        <p className="muted small">
          The conductor chosen here is named in the schedule, the labels, the properties and the sheets. It does not change the sag: that comes from the sag constants in Design criteria.
          {design.takeoff ? ' The line quantities keep the wires per phase of the quantity rules.' : ''}
        </p>
        {volts.length > 0 ? (
          <div className="ls-scroll">
            <table>
              <thead>
                <tr><th scope="col" className="ls-name">Voltage</th><th scope="col">Conductor</th><th scope="col">OPGW or shield wire</th><th scope="col">Wires per phase</th><th scope="col">Conductor is shown as</th></tr>
              </thead>
              <tbody>
                {volts.map((v) => (
                  <tr key={v}>
                    <th scope="row" className="ls-name">{VOLTAGES[v].label}</th>
                    <td>{wireSelect(v, 'cond')}</td>
                    <td>{wireSelect(v, 'gw')}</td>
                    <td>
                      <input
                        inputMode="numeric" maxLength={2} value={choices[v].bundle} placeholder={String(bundleOf({}, v))} aria-label={`Wires per phase, ${VOLTAGES[v].label}`}
                        aria-invalid={tried > 0 && badBundle.has(v)} onChange={(e) => pick(v, { bundle: e.target.value })}
                      />
                      {tried > 0 && badBundle.has(v) && <span className="bad"> Enter 1 to 12</span>}
                    </td>
                    <td className={`wl-name${choices[v].cond ? '' : ' muted'}`}>
                      {choices[v].cond ? (library.find((w) => w.id === choices[v].cond)?.name ? conductorName({ library, wireOf }, v) : 'Wire without a name') : `${VOLTAGES[v].conductor}, usual for the class, not chosen`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="small">No voltage is in use yet. Build a line first.</p>}
      </div>
      <div className="info-actions imp-actions">
        {tried > 0 && wrong && <span className="bad small" role="alert">Correct the marked values to save</span>}
        <button className="primary" onClick={save}>Save</button>
        <button onClick={leave}>Cancel</button>
      </div>
    </Modal>
  );
}

function WireRow({ r, i, errors, focus, used, onChange, onRemove }: {
  r: LibraryDraft; i: number; errors?: LibraryErrors; focus: boolean; used: VoltageId[]; onChange: (r: LibraryDraft) => void; onRemove: () => void;
}) {
  const name = r.name.trim() || `row ${i + 1}`;
  const wrong = errors && [{ key: 'name' as const, label: 'Name' }, ...WIRE_COLUMNS].filter((c) => errors[c.key]);
  return (
    <>
      <tr>
        <td className="ls-name">
          <input
            data-row={i} data-col={0} autoFocus={focus} className="wide" maxLength={MAX_WIRE_NAME} aria-label={`Name, ${name}`}
            aria-invalid={!!errors?.name} value={r.name} onChange={(e) => onChange(editRow(r, 'name', e.target.value))}
          />
        </td>
        <td>
          <select
            aria-label={`Kind, ${name}`} value={r.kind} disabled={used.length > 0} onChange={(e) => onChange({ ...r, kind: e.target.value as Kind })}
            title={used.length ? `Used for ${used.map((v) => VOLTAGES[v].label).join(', ')}. Choose another wire there to change the kind` : undefined}
          >
            {(Object.keys(KIND_NAME) as Kind[]).map((k) => <option key={k} value={k}>{KIND_NAME[k]}</option>)}
          </select>
        </td>
        {WIRE_COLUMNS.map((c, k) => (
          <td key={c.key}>
            <input
              data-row={i} data-col={k + 1} className={c.max ? 'wide' : undefined} inputMode={c.max ? 'text' : 'decimal'} maxLength={c.max ?? 14}
              placeholder={c.hint} title={c.max ? undefined : c.title} aria-label={`${c.title}, ${name}`} aria-invalid={!!errors?.[c.key]} value={r[c.key]}
              onChange={(e) => onChange(editRow(r, c.key, e.target.value))}
            />
          </td>
        ))}
        <td><button className="proj-icon danger" onClick={onRemove} title="Remove" aria-label={`Remove ${name}`}><Icon name="close" /></button></td>
      </tr>
      {r.unchecked && (
        <tr><td colSpan={WIRE_COLUMNS.length + 3} className="wl-note" role="status">A number of {name} changed, so it no longer counts as checked by {r.unchecked}. Check it against the data sheet again.</td></tr>
      )}
      {wrong && wrong.length > 0 && (
        <tr><td colSpan={WIRE_COLUMNS.length + 3} className="ls-err bad">{wrong.map((c) => `${c.label.replace(/ \(.*\)$/, '')}: ${errors[c.key]}`).join(' · ')}</td></tr>
      )}
    </>
  );
}
