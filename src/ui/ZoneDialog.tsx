import { useId, useState } from 'react';
import { clearanceTarget, LAND_USE_LABEL, LAND_USES, LandUse, useClearance } from '../core/lineDesign';
import { useStore } from '../core/store';
import type { Structure } from '../core/types';
import { nearestOnSpan } from '../network/crossings';
import { chainage, pointOnLine, Profile } from '../network/profile';
import { Modal } from './Modal';
import { pointAt, readStation } from './profile/at';
import { Icon } from './Icons';

// Add or edit a stretch of land use under the line: what it is, where it starts and
// ends, and the clearance to keep there if it is not the usual one for that use.

const tidy = (v: number) => String(+v.toFixed(2));
/** Shortest zone (m). */
const LEAST = 0.1;

export function ZoneDialog({ profile, structures, at, onClose }: {
  profile: Profile; structures: Record<string, Structure>; at: { id?: string; x0?: number; x1?: number }; onClose: () => void;
}) {
  const uid = useId();
  const [stored] = useState(() => (at.id ? useStore.getState().zones[at.id] : undefined));
  const [start] = useState(() => ({ x0: at.x0 == null ? '' : tidy(at.x0), x1: at.x1 == null ? '' : tidy(at.x1) }));
  const [use, setUse] = useState<LandUse>(stored?.use ?? 'road');
  const [from, setFrom] = useState(start.x0);
  const [to, setTo] = useState(start.x1);
  const [own, setOwn] = useState(stored?.clearance == null ? '' : String(stored.clearance));
  const [note, setNote] = useState(stored?.note ?? '');
  /** An empty box is only called a mistake once saving was tried. */
  const [tried, setTried] = useState(false);

  // the end of the line may be typed as shown, rounded to the centimetre
  const onLine = (v: number) => v >= 0 && v <= profile.length + 0.005;
  const x0 = readStation(from);
  const x1 = Math.min(readStation(to), profile.length);
  const where = `Enter a station from 0 to ${profile.length.toFixed(2)} m, as 1234.5 or 1+234.5.`;
  const fromErr = onLine(x0) ? '' : where;
  const toErr = !onLine(readStation(to)) ? where : !fromErr && x1 - x0 < LEAST ? 'The end must come after the start.' : '';
  const c = own.trim() ? Number(own) : null;
  const ownErr = c == null || (c >= 0.1 && c <= 50) ? '' : 'Enter 0.1 to 50 m, or leave it empty.';
  const valid = !fromErr && !toErr && !ownErr;

  const voltage = pointAt(profile, fromErr ? 0 : x0).span.voltage;
  const line = clearanceTarget(voltage);
  const usual = useClearance(voltage, use);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!valid) return;
    // an end that was not moved stays exactly where it was stored
    const ends = stored && [stored.a, stored.b];
    const place = (text: string, was: string, x: number) => {
      const p = pointOnLine(profile, structures, x);
      if (!ends || text !== was) return p;
      const [a, b] = ends.map((q) => nearestOnSpan(p, p, q).d);
      return a <= b ? ends[0] : ends[1];
    };
    useStore.getState().putZone({
      id: stored?.id, use, a: place(from, start.x0, x0), b: place(to, start.x1, x1),
      ...(c != null && { clearance: c }), ...(note.trim() && { note: note.trim() }),
    });
    onClose();
  };
  const remove = () => {
    useStore.getState().removeZone(stored!.id);
    onClose();
  };

  const title = stored ? 'Edit land use' : 'Add land use';
  /** Properties tying a box to its message, and the message itself. */
  const check = (id: string, text: string, value: string) => {
    const bad = !!text && (tried || !!value.trim());
    return {
      box: { 'aria-invalid': bad, 'aria-describedby': bad ? `${uid}-${id}-e` : undefined },
      msg: bad && <span id={`${uid}-${id}-e`} className="bad small">{text}</span>,
    };
  };
  const fromC = check('from', fromErr, from);
  const toC = check('to', toErr, to);
  const ownC = check('own', ownErr, own);

  return (
    <Modal label={title} className="zone-dlg" onClose={onClose}>
      <div className="info-head"><b>{title}</b><button type="button" className="x" onClick={onClose} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <form onSubmit={save} noValidate>
        <div className="imp-grid">
          <label htmlFor={`${uid}-use`}>Land use</label>
          <select id={`${uid}-use`} value={use} onChange={(e) => setUse(e.target.value as LandUse)}>
            {LAND_USES.map((u) => <option key={u} value={u}>{LAND_USE_LABEL[u]}</option>)}
          </select>
          <label htmlFor={`${uid}-from`}>From station (m)</label>
          <div className="zone-cell">
            <input id={`${uid}-from`} maxLength={16} autoComplete="off" value={from} onChange={(e) => setFrom(e.target.value)} placeholder="1+234.5" {...fromC.box} />
            {fromC.msg}
          </div>
          <label htmlFor={`${uid}-to`}>To station (m)</label>
          <div className="zone-cell">
            <input id={`${uid}-to`} maxLength={16} autoComplete="off" value={to} onChange={(e) => setTo(e.target.value)} placeholder="1+260" {...toC.box} />
            {toC.msg}
          </div>
          <label htmlFor={`${uid}-own`}>Own clearance (m, optional)</label>
          <div className="zone-cell">
            <input id={`${uid}-own`} type="number" step="any" min={0.1} max={50} value={own} onChange={(e) => setOwn(e.target.value)} placeholder={String(usual ?? line)} {...ownC.box} />
            {ownC.msg}
          </div>
          <label htmlFor={`${uid}-n`}>Note (optional)</label>
          <input id={`${uid}-n`} maxLength={60} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <p className="zone-need" aria-live="polite">
          {!valid ? 'The clearance to keep shows here once the values above are complete.' : (
            <>
              <b>Keeps {c ?? usual ?? line} m from {chainage(x0, 1)} to {chainage(x1, 1)}.</b>{' '}
              {c == null && usual == null && 'No clearance is set for this land use, so the line\'s own is kept. '}
              Without a zone the line keeps {line} m. Where zones overlap, the larger clearance counts.
            </>
          )}
        </p>
        <div className="info-actions imp-actions">
          {stored && <button type="button" className="danger zone-remove" onClick={remove}>Remove</button>}
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary">{stored ? 'Save' : 'Add land use'}</button>
        </div>
      </form>
    </Modal>
  );
}
