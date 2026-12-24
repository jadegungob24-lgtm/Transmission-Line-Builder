import { useId, useState } from 'react';
import type { LL } from '../core/geo';
import { useStore } from '../core/store';
import type { Structure } from '../core/types';
import { nearestOnSpan } from '../network/crossings';
import { LineNote, NOTE_KINDS, NOTE_LABEL, NoteKind, placeNotes, STANDING, tooClose } from '../network/lineNotes';
import { chainage, pointOnLine, Profile } from '../network/profile';
import { Modal } from './Modal';
import { readStation } from './profile/at';
import { Icon } from './Icons';

// Add or edit a thing along the line: a tree, building, road or river at a station or
// over a stretch, or a part of the circuit that goes on underground from one end.

const tidy = (v: number) => String(+v.toFixed(2));
/** Shortest stretch (m). */
const LEAST = 0.1;
/** An empty box is not zero. */
const num = (s: string) => (s.trim() ? Number(s) : NaN);

/** `profile` is the line at its most sag, which the gap is worked out for. */
export function NoteDialog({ profile, structures, at, onClose }: {
  profile: Profile; structures: Record<string, Structure>; at: { id?: string; x0?: number; x1?: number }; onClose: () => void;
}) {
  const uid = useId();
  const min = useStore((s) => s.design.objectGap);
  const all = useStore((s) => s.notes);
  const spans = useStore((s) => s.spans);
  const [stored] = useState(() => (at.id ? useStore.getState().notes[at.id] : undefined));
  // a single place has the same station twice: its end stays empty
  const [start] = useState(() => ({ x0: at.x0 == null ? '' : tidy(at.x0), x1: at.x0 == null || at.x1 == null || at.x1 - at.x0 < LEAST ? '' : tidy(at.x1) }));
  const first = profile.stations[0];
  const last = profile.stations[profile.stations.length - 1];
  const [kind, setKind] = useState<NoteKind>(stored?.kind ?? 'tree');
  const [from, setFrom] = useState(start.x0);
  const [to, setTo] = useState(start.x1);
  const [height, setHeight] = useState(stored?.height == null ? '' : String(stored.height));
  const [st, setSt] = useState(() => stored?.st ?? (at.x0 != null && at.x0 < profile.length / 2 ? first.id : last.id));
  const [length, setLength] = useState(stored?.length == null ? '' : String(stored.length));
  const [text, setText] = useState(stored?.text ?? '');
  /** An empty box is only called a mistake once saving was tried. */
  const [tried, setTried] = useState(false);

  const below = kind === 'underground';
  const stands = STANDING.includes(kind);
  // the end of the line may be typed as shown, rounded to the centimetre
  const onLine = (v: number) => v >= 0 && v <= profile.length + 0.005;
  const x0 = Math.min(readStation(from), profile.length);
  const x1 = Math.min(readStation(to), profile.length);
  const where = `Enter a station from 0 to ${profile.length.toFixed(2)} m, as 1234.5 or 1+234.5.`;
  const fromErr = below || onLine(readStation(from)) ? '' : where;
  const toErr = below || !to.trim() ? '' : !onLine(readStation(to)) ? where : !fromErr && x1 - x0 < LEAST - 1e-6 ? 'The end must come after the start.' : '';
  const h = num(height);
  const heightErr = !stands || !height.trim() || (h > 0 && h <= 200) ? '' : 'Enter a height up to 200 m, or leave it empty.';
  const len = num(length);
  const lengthErr = !below || (len > 0 && len <= 100000) ? '' : 'Enter the length in metres, up to 100000.';
  const others = Object.values(spans).filter((s) => s.a === st || s.b === st).length > 1;
  const twice = Object.values(all).some((n) => n.kind === 'underground' && n.st === st && n.id !== stored?.id);
  const endErr = !below ? '' : others ? 'Other lines meet at this structure, so an underground part cannot go on from it.' : twice ? 'An underground part already goes on from here. Click it on the drawing to edit it.' : '';
  const valid = !fromErr && !toErr && !heightErr && !lengthErr && !endErr;

  const build = (): Omit<LineNote, 'id'> => {
    const label = text.trim() ? { text: text.trim() } : {};
    if (below) return { kind, st, length: len, ...label };
    const size = stands && height.trim() ? { height: h } : {};
    const spot = (x: number) => pointOnLine(profile, structures, x);
    const { a, b } = stored ?? {};
    // one that lies straight across the line has a single station: it is moved as a whole
    if (a && b && !start.x1 && !to.trim()) {
      const [p, q] = [spot(at.x0!), spot(x0)];
      const move = (c: LL) => (from === start.x0 ? c : { lng: c.lng + q.lng - p.lng, lat: c.lat + q.lat - p.lat });
      return { kind, a: move(a), b: move(b), ...size, ...label };
    }
    // an end that was not moved stays exactly where it was stored: it may stand beside the line
    const place = (typed: string, was: string, x: number) => {
      const p = spot(x);
      if (!a || typed !== was) return p;
      return !b || nearestOnSpan(p, p, a).d <= nearestOnSpan(p, p, b).d ? a : b;
    };
    return { kind, a: place(from, start.x0, x0), ...(to.trim() && { b: place(to, start.x1, x1) }), ...size, ...label };
  };
  const placed = valid && !below ? placeNotes(profile, structures, { new: { ...build(), id: 'new' } })[0] : undefined;
  const low = !!placed && tooClose(placed, min);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!valid) return;
    useStore.getState().putNote({ id: stored?.id, ...build() });
    onClose();
  };
  const remove = () => {
    useStore.getState().removeNote(stored!.id);
    onClose();
  };

  const title = stored ? 'Edit note' : 'Add a note';
  /** Properties tying a box to its message, and the message itself. */
  const check = (id: string, message: string, value: string) => {
    const bad = !!message && (tried || !!value.trim());
    return {
      box: { 'aria-invalid': bad, 'aria-describedby': bad ? `${uid}-${id}-e` : undefined },
      msg: bad && <span id={`${uid}-${id}-e`} className="bad small">{message}</span>,
    };
  };
  const fromC = check('from', fromErr, from);
  const toC = check('to', toErr, to);
  const heightC = check('h', heightErr, height);
  const lengthC = check('len', lengthErr, length);
  const endC = check('st', endErr, st);

  const about = () => {
    if (!valid) return below ? 'Complete the values above to add the underground part.' : 'What the drawing will show appears here once the values above are complete.';
    if (below) return 'Drawn as a dashed line going down from this structure, not to scale. The Structure List gets a row for it.';
    if (!stands) return `Drawn at ground level${to.trim() ? ` from ${chainage(x0, 1)} to ${chainage(x1, 1)}` : ` at ${chainage(x0, 1)}`}.`;
    if (!placed) return 'It is too far from this line to be drawn.';
    if (placed.top == null) return 'Enter a height to see the gap to the conductor.';
    if (placed.beside) return `It stands ${placed.off.toFixed(1)} m beside the line, gap not worked out.`;
    if (placed.gap == null) return 'The ground elevation of a structure is not read yet, so the gap is not worked out.';
    return (
      <>
        <b>{placed.gap > 0 ? `Gap: ${placed.gap.toFixed(2)} m to the lowest conductor at the most sag` : 'It reaches the lowest conductor at the most sag'}{to.trim() ? `, at ${chainage(placed.at, 1)}` : ''}.</b>{' '}
        {min == null ? 'No smallest gap is set for this project.' : low ? `Below the ${min} m minimum.` : `Meets the ${min} m minimum.`}
      </>
    );
  };

  return (
    <Modal label={title} className="zone-dlg" onClose={onClose}>
      <div className="info-head"><b>{title}</b><button type="button" className="x" onClick={onClose} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <form onSubmit={save} noValidate>
        <div className="imp-grid">
          <label htmlFor={`${uid}-kind`}>What it is</label>
          <select id={`${uid}-kind`} value={kind} onChange={(e) => { setKind(e.target.value as NoteKind); setTried(false); }}>
            {NOTE_KINDS.map((k) => <option key={k} value={k}>{NOTE_LABEL[k]}</option>)}
          </select>
          {below ? (
            <>
              <label htmlFor={`${uid}-st`}>Goes on from</label>
              <div className="zone-cell">
                <select id={`${uid}-st`} value={st} onChange={(e) => setSt(e.target.value)} {...endC.box}>
                  <option value={first.id}>First structure ({first.tag})</option>
                  {last.id !== first.id && <option value={last.id}>Last structure ({last.tag})</option>}
                </select>
                {endC.msg}
              </div>
              <label htmlFor={`${uid}-len`}>Length (m)</label>
              <div className="zone-cell">
                <input id={`${uid}-len`} type="number" step="any" min={0} max={100000} value={length} onChange={(e) => setLength(e.target.value)} {...lengthC.box} />
                {lengthC.msg}
              </div>
            </>
          ) : (
            <>
              <label htmlFor={`${uid}-from`}>Station (m)</label>
              <div className="zone-cell">
                <input id={`${uid}-from`} maxLength={16} autoComplete="off" value={from} onChange={(e) => setFrom(e.target.value)} placeholder="1+234.5" {...fromC.box} />
                {fromC.msg}
              </div>
              <label htmlFor={`${uid}-to`}>To station (m, optional)</label>
              <div className="zone-cell">
                <input id={`${uid}-to`} maxLength={16} autoComplete="off" value={to} onChange={(e) => setTo(e.target.value)} placeholder="For a stretch" {...toC.box} />
                {toC.msg}
              </div>
            </>
          )}
          {stands && (
            <>
              <label htmlFor={`${uid}-h`}>Height above ground (m, optional)</label>
              <div className="zone-cell">
                <input id={`${uid}-h`} type="number" step="any" min={0} max={200} value={height} onChange={(e) => setHeight(e.target.value)} {...heightC.box} />
                {heightC.msg}
              </div>
            </>
          )}
          <label htmlFor={`${uid}-t`}>Label (optional)</label>
          <input id={`${uid}-t`} maxLength={60} value={text} onChange={(e) => setText(e.target.value)} placeholder={NOTE_LABEL[kind]} />
        </div>
        <p className={`zone-need${low ? ' low' : ''}`} aria-live="polite">{about()}</p>
        <div className="info-actions imp-actions">
          {stored && <button type="button" className="danger zone-remove" onClick={remove}>Remove</button>}
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary">{stored ? 'Save' : 'Add note'}</button>
        </div>
      </form>
    </Modal>
  );
}
