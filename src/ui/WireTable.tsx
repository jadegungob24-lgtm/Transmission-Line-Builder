import { VoltageId, VOLTAGES } from '../catalog/voltages';
import type { WireConstants } from '../core/lineDesign';
import { CONDITIONS, LOAD_LABEL, WIRE_ROWS, wireHints, WireText, wireWarnings } from './wireText';

/** The sag constants of one voltage: to type in, or without `onChange` to read. */
export function WireTable({ v, t, error, onChange }: { v: VoltageId; t: WireText; error?: (k: keyof WireConstants) => string | undefined; onChange?: (t: WireText) => void }) {
  const hints = wireHints(v, t);
  const wrong = WIRE_ROWS.flatMap((r) => r.keys.flatMap((k, i) => {
    const err = error?.(k);
    return err ? [`${r.label}, ${LOAD_LABEL[CONDITIONS[i]].toLowerCase()}: ${err}`] : [];
  }));
  return (
    <>
      <table className="ls-wires">
        <thead><tr><th scope="col">Constant (m)</th>{CONDITIONS.map((c) => <th key={c} scope="col">{LOAD_LABEL[c]}</th>)}</tr></thead>
        <tbody>
          {WIRE_ROWS.map((r) => (
            <tr key={r.label}>
              <th scope="row">{r.label}</th>
              {r.keys.map((k, i) => (
                <td key={k}>
                  {onChange ? (
                    <input
                      inputMode="decimal" maxLength={12} aria-label={`${VOLTAGES[v].label}, ${r.label}, ${LOAD_LABEL[CONDITIONS[i]].toLowerCase()} constant (m)`} placeholder={hints[k]} value={t[k]}
                      aria-invalid={!!error?.(k)} onChange={(e) => onChange({ ...t, [k]: e.target.value })}
                    />
                  ) : t[k].trim() || <span className="muted" title="Not entered. This is what is used">{hints[k]}</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {wrong.map((w) => <p key={w} className="bad small">{w}</p>)}
      {wireWarnings(v, t).map((w) => <p key={w} className="ls-warn small" role="status">{w}</p>)}
    </>
  );
}
