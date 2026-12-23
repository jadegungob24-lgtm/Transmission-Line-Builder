import { useId, useState } from 'react';
import { useStore } from '../core/store';
import { hasElev } from '../core/terrain';
import type { Structure } from '../core/types';
import { findCrossings } from '../network/crossings';
import { pointOnLine, Profile } from '../network/profile';
import { hasCondition } from '../core/lineDesign';
import { Modal } from './Modal';
import { pointAt, readStation } from './profile/at';
import './crossings.css';

// Add or edit another line that ours passes under or over: its voltage, where it is
// along the line and how high its wire hangs. The gap to our wires shows as you type.

const KVS = [13.8, 34.5, 69, 138, 230, 350, 500];
const tidy = (v: number, digits: number) => String(+v.toFixed(digits));
/** An empty box is not zero. */
const num = (s: string) => (s.trim() ? Number(s) : NaN);

const spanAt = (p: Profile, x: number) => p.spans.find((s) => x <= s.x0 + s.length) ?? p.spans[p.spans.length - 1];

export function CrossingDialog({ profile, structures, at, onClose }: {
  profile: Profile; structures: Record<string, Structure>; at: { id?: string; x: number; z: number; ground: number }; onClose: () => void;
}) {
  const uid = useId();
  const spans = useStore((s) => s.spans);
  const [stored] = useState(() => (at.id ? useStore.getState().crossings[at.id] : undefined));
  const [x0] = useState(() => tidy(at.x, 2));
  const [pick, setPick] = useState(() => (stored && !KVS.includes(stored.kv) ? 'other' : String(stored?.kv ?? 138)));
  const [other, setOther] = useState(() => (stored && !KVS.includes(stored.kv) ? String(stored.kv) : ''));
  const [station, setStation] = useState(x0);
  const [above, setAbove] = useState(false);
  const [height, setHeight] = useState(() => tidy(stored?.z ?? at.z, 3));
  const [note, setNote] = useState(stored?.note ?? '');
  /** An empty box is only called a mistake once saving was tried. */
  const [tried, setTried] = useState(false);

  const kv = num(pick === 'other' ? other : pick);
  // the end of the line may be typed as shown, rounded to the centimetre
  const typedX = readStation(station);
  const x = Math.min(typedX, profile.length);
  const kvErr = kv > 0 && kv <= 1500 ? '' : 'Enter a voltage in kV, up to 1500.';
  const xErr = typedX >= 0 && typedX <= profile.length + 0.005 ? '' : `Enter a station from 0 to ${profile.length.toFixed(2)} m, as 1234.5 or 1+234.5.`;

  const span = xErr ? null : spanAt(profile, x);
  const known = !!span && [span.from, span.to].every((id) => structures[id] && hasElev(structures[id]));
  const ground = span && known ? pointAt(profile, x).pt.ground : null;
  const h = num(height);
  const z = above ? (ground == null ? NaN : ground + h) : h;
  const zErr = !isFinite(h) ? 'Enter a height in metres.'
    // without the ground there is nothing to measure the height from
    : above && span && !known ? 'The ground elevation here is not read yet. Enter the elevation above sea level instead.'
      : above ? (h > 0 && h <= 500 ? '' : 'Enter a height above ground, up to 500 m.')
        : h >= -100 && h <= 5000 ? '' : 'Enter an elevation from −100 to 5000 m.';
  const valid = !kvErr && !xErr && !zErr;

  // left where it was entered unless it is moved: it may stand a little beside the line
  const place = () => (stored && station === x0 ? { lng: stored.lng, lat: stored.lat } : pointOnLine(profile, structures, x));
  // worked out the same way as the checks, on this span only, so both show the same gap
  const cold = !!span && !!spans[span.id] && hasCondition(spans[span.id], 'cold');
  const gapAt = (when: 'hot' | 'cold') => findCrossings(structures, { [span!.id]: spans[span!.id] }, { new: { id: 'new', kv, z, ...place() } }, when)[0];
  // a line above ours is nearest when our wires are cold, one below when they are hot
  const both = valid && span && spans[span.id] ? [gapAt('hot'), ...(cold ? [gapAt('cold')] : [])].filter(Boolean) : [];
  const gap = both.length ? both.reduce((a, b) => (b.gap < a.gap ? b : a)) : undefined;
  const when = !cold ? '' : gap === both[0] ? ', hot' : ', cold';

  const measure = (toAbove: boolean) => {
    if (toAbove === above) return;
    if (ground != null && isFinite(h)) setHeight(tidy(toAbove ? h - ground : h + ground, 3));
    setAbove(toAbove);
  };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!valid) return;
    useStore.getState().putCrossing({ id: stored?.id, ...place(), kv, z, ...(note.trim() && { note: note.trim() }) });
    onClose();
  };
  const remove = () => {
    useStore.getState().removeCrossing(stored!.id);
    onClose();
  };

  const title = stored ? 'Edit line crossing' : 'Add a line crossing';
  /** Properties tying a box to its message, and the message itself. */
  const check = (id: string, text: string, value: string) => {
    const bad = !!text && (tried || !!value.trim());
    return {
      box: { 'aria-invalid': bad, 'aria-describedby': bad ? `${uid}-${id}-e` : undefined },
      msg: bad && <span id={`${uid}-${id}-e`} className="bad small">{text}</span>,
    };
  };
  const kvC = check('kv', pick === 'other' ? kvErr : '', other);
  const xC = check('x', xErr, station);
  const zC = check('z', zErr, height);

  return (
    <Modal label={title} className="cross-dlg" onClose={onClose}>
      <div className="info-head"><b>{title}</b><button className="x" onClick={onClose} title="Close (Esc)" aria-label="Close">×</button></div>
      <form onSubmit={save} noValidate>
        <div className="imp-grid">
          <label htmlFor={`${uid}-kv`}>Voltage</label>
          <div className="cross-cell">
            <div className="cross-kv">
              <select id={`${uid}-kv`} value={pick} onChange={(e) => setPick(e.target.value)}>
                {KVS.map((v) => <option key={v} value={v}>{v} kV</option>)}
                <option value="other">Other</option>
              </select>
              {pick === 'other' && <input type="number" step="any" min={0} value={other} onChange={(e) => setOther(e.target.value)} placeholder="kV" aria-label="Voltage in kV" {...kvC.box} />}
            </div>
            {kvC.msg}
          </div>
          <label htmlFor={`${uid}-x`}>Distance along the line (m)</label>
          <div className="cross-cell">
            <input id={`${uid}-x`} maxLength={16} autoComplete="off" value={station} onChange={(e) => setStation(e.target.value)} {...xC.box} />
            {xC.msg}
          </div>
          <span id={`${uid}-m`}>Wire height given as</span>
          <div className="seg" role="group" aria-labelledby={`${uid}-m`}>
            <button type="button" className={above ? '' : 'on'} aria-pressed={!above} onClick={() => measure(false)}>Above sea level</button>
            <button type="button" className={above ? 'on' : ''} aria-pressed={above} onClick={() => measure(true)}>Above ground</button>
          </div>
          <label htmlFor={`${uid}-z`}>{above ? 'Height above ground (m)' : 'Elevation (m)'}</label>
          <div className="cross-cell">
            <input id={`${uid}-z`} type="number" step="any" value={height} onChange={(e) => setHeight(e.target.value)} {...zC.box} />
            {zC.msg}
            {ground != null && <span className="muted small">Ground here is at {ground.toFixed(2)} m{above && !zErr ? `, so the wire is at ${z.toFixed(2)} m` : ''}.</span>}
          </div>
          <label htmlFor={`${uid}-n`}>Label (optional)</label>
          <input id={`${uid}-n`} maxLength={60} value={note} onChange={(e) => setNote(e.target.value)} placeholder={kvErr ? '' : `${kv} kV line`} />
        </div>
        <p className={`cross-gap${gap?.low ? ' low' : ''}`} aria-live="polite">
          {!gap ? 'The gap to your wires shows here once the values above are complete.' : (
            <>
              <b>Gap: {[gap.gw && `${gap.gw.gap.toFixed(2)} m to the OPGW`, gap.cond && `${gap.cond.gap.toFixed(2)} m to the conductor`].filter(Boolean).join(', ')}{when}.</b>{' '}
              {!gap.known ? 'Not checked: the ground elevation of a structure is not read yet.'
                : gap.min == null ? 'No minimum is set for this voltage.'
                  : gap.low ? `Below the ${gap.min} m minimum.` : `Meets the ${gap.min} m minimum.`}
            </>
          )}
        </p>
        <div className="info-actions imp-actions">
          {stored && <button type="button" className="danger cross-remove" onClick={remove}>Remove</button>}
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary">{stored ? 'Save' : 'Add crossing'}</button>
        </div>
      </form>
    </Modal>
  );
}
