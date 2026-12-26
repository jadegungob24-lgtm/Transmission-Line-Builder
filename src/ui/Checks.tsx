import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { fillElevations, retryClearance, useClearanceRefresh, useTerrain } from '../core/elevations';
import type { LL } from '../core/geo';
import { setActiveDesign } from '../core/lineDesign';
import type { Accepted } from '../core/planning';
import { useStore } from '../core/store';
import { loadTerrain, pointsBetween, sampleTerrain } from '../core/terrain';
import type { Selection } from '../core/types';
import { runtime } from '../map/runtime';
import { acceptance, canAccept, countOpen, OpenStatus } from '../network/accepted';
import {
  CHECK_TYPES, CheckAction, CheckInput, CheckRecord, CheckRow, CheckStatus, CheckType, groundCheck, lineIndex, objectChecks, projectChecks, STATUSES,
} from '../network/checks';
import { neighbours } from '../network/connectivity';
import type { LineCache } from '../network/scheduleData';
import { zonesOnSpans } from '../network/zones';
import { ACCEPT_MAX, acceptErrors, acceptFindings, checkedDesign, dayOf, groupOpen, lastName, lostAcceptances, takeBack } from './acceptDraft';
import type { IconName } from './iconData';
import { Icon } from './Icons';
import { setLayout, showMap } from './layout';
import { noProfile, showInProfile } from './locate';
import { setMark, useMark } from './mark';
import './checks.css';

// The design checks (network/checks.ts): running them while the project changes, and the panel with
// every result, the passed ones too.

/** What the checks found: for the panel, and the number on its tab. */
export const useCheckList = create<{ checks: CheckRecord[]; lines: { key: string; name: string; spans: string[] }[]; pending: boolean }>()(() => ({ checks: [], lines: [], pending: false }));

// ------------------------------------------------------------------ running them

/** Spans worked out in one go before the app gets a turn. */
const BATCH = 60;
interface Kept { refs: unknown[]; record: CheckRecord | null }

/** Runs the checks all the time, whether or not the panel is open. */
export function RunChecks() {
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const design = useStore((s) => checkedDesign(s.design));
  const crossings = useStore((s) => s.crossings);
  const zones = useStore((s) => s.zones);
  const notes = useStore((s) => s.notes);
  const crs = useStore((s) => s.crs);
  const meta = useStore((s) => s.explorer.lines);
  const rowMinM = useStore((s) => s.env.rowMinCenterM);
  const survey = useStore((s) => s.ground);
  const moving = useStore((s) => s.movingId != null);
  const request = useClearanceRefresh((s) => s.request);
  const { failed, busy } = useTerrain();
  const input = useMemo<CheckInput>(() => ({ structures, spans, design, crossings, zones, notes, crs, meta, rowMinM }), [structures, spans, design, crossings, zones, notes, crs, meta, rowMinM]);
  const [quick, setQuick] = useState<{ of: unknown; records: CheckRecord[]; lines: { key: string; name: string; spans: string[] }[] }>({ of: null, records: [], lines: [] });
  const [slow, setSlow] = useState<{ of: unknown; records: CheckRecord[] }>({ of: null, records: [] });
  const lineCache = useRef<LineCache>(new Map());
  const spanCache = useRef(new Map<string, Kept>());
  const empty = !Object.keys(structures).length;

  // what the project holds already
  const quickOf = useMemo(() => ({ input, failed, busy }), [input, failed, busy]);
  useEffect(() => {
    if (moving || empty) return;
    const t = window.setTimeout(() => {
      if (!isNow(input)) return;
      const idx = lineIndex(input);
      setQuick({ of: quickOf, records: projectChecks({ ...input, terrain: { failed, busy } }, idx, lineCache.current), lines: idx.lines.map(({ key, name, spans }) => ({ key, name, spans })) });
    }, 150);
    return () => window.clearTimeout(t);
  }, [quickOf, moving, empty]); // eslint-disable-line react-hooks/exhaustive-deps

  // what needs the ground under the spans
  const slowOf = useMemo(() => ({ input, survey, request }), [input, survey, request]);
  useEffect(() => {
    if (moving || empty) return;
    let live = true;
    const t = window.setTimeout(async () => {
      const list = Object.values(spans).filter((sp) => structures[sp.a] && structures[sp.b]);
      if (list.length) await loadTerrain(list.flatMap((sp) => pointsBetween(structures[sp.a], structures[sp.b])));
      const ready = () => live && isNow(input) && useStore.getState().ground === survey;
      if (!ready()) return;
      const idx = lineIndex(input);
      const map = zonesOnSpans(structures, spans, zones);
      const ground = (lng: number, lat: number) => sampleTerrain({ lng, lat });
      const records: CheckRecord[] = [];
      const next = new Map<string, Kept>();
      let n = 0;
      for (const sp of list) {
        const line = idx.ofSpan.get(sp.id)?.key;
        const refs = [sp, structures[sp.a], structures[sp.b], design, survey, crs, line, JSON.stringify(map.on.get(sp.id) ?? null)];
        let kept = spanCache.current.get(sp.id);
        if (!kept || kept.refs.some((r, i) => r !== refs[i])) {
          if (++n % BATCH === 0) {
            await new Promise((r) => window.setTimeout(r));
            if (!ready()) return;
          }
          kept = { refs, record: groundCheck(sp, input, map, ground, line) };
        }
        if (kept.record) records.push(kept.record);
        // missing ground may be there the next time
        if (!kept.record?.action) next.set(sp.id, kept);
      }
      records.push(...objectChecks(input, idx, ground));
      spanCache.current = next;
      setSlow({ of: slowOf, records });
      if (list.length) useClearanceRefresh.setState((s) => ({ completed: s.completed + 1 }));
    }, 500);
    return () => { live = false; window.clearTimeout(t); };
  }, [slowOf, moving, empty]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (empty) { useCheckList.setState({ checks: [], lines: [], pending: false }); setMark(null); return; }
    const pending = moving || quick.of !== quickOf || slow.of !== slowOf;
    // while a change is worked out the last results stay, but not those of what is gone
    const there = (r: CheckRecord) => !r.sel || !!(r.sel.kind === 'span' ? spans : structures)[r.sel.id];
    const checks = [...slow.records, ...quick.records].filter(there);
    useCheckList.setState({ checks, lines: quick.lines, pending });
    const { mark } = useMark.getState();
    if (pending || !mark) return;
    // the mark says what the check says now
    const now = checks.find((r) => r.key === mark.key)?.place ?? null;
    if (JSON.stringify(now) !== JSON.stringify(mark)) setMark(now);
  }, [quick, slow, quickOf, slowOf, moving, empty]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
/** The wire calculations read the design of the project as it is now, so older input must wait for its turn. */
const isNow = (p: CheckInput) => { const s = useStore.getState(); return checkedDesign(s.design) === p.design && s.structures === p.structures && s.spans === p.spans; };

// ------------------------------------------------------------------ going there

const centreOn = (at: LL) => {
  const { map, nav } = runtime;
  nav?.interrupt();
  map?.easeTo({ center: [at.lng, at.lat], zoom: Math.max(map.getZoom(), 15.5), duration: 800 });
};
/** Select something and bring it into view; `at` = the place on it to centre on. */
export function showOnMap(sel: Selection, at?: LL) {
  const s = useStore.getState();
  const sp = sel.kind === 'span' ? s.spans[sel.id] : null;
  const a = sel.kind === 'structure' ? s.structures[sel.id] : sp && s.structures[sp.a];
  const b = sp ? s.structures[sp.b] : a;
  if (!a || !b) return;
  s.set({ selected: sel, multi: [] });
  centreOn(at ?? { lng: (a.lng + b.lng) / 2, lat: (a.lat + b.lat) / 2 });
}

function goTo(r: CheckRecord) {
  const { structures, spans } = useStore.getState();
  // the map and the profile have to be in sight together, also when this panel fills the workspace
  showMap();
  setMark(r.place ?? null);
  if (r.sel && !(r.sel.kind === 'span' ? spans : structures)[r.sel.id]) return;
  if (r.sel) {
    // where several lines meet, the profile is that of one of the spans
    const beside = r.sel.kind === 'structure' && noProfile(r.sel.id) ? neighbours(r.sel.id, spans)[0]?.span.id : null;
    const on = beside ? { kind: 'span' as const, id: beside } : r.sel.kind === 'structure' && noProfile(r.sel.id) ? null : r.sel;
    showOnMap(r.sel, r.place);
    if (on) showInProfile(on);
  }
  // a line that is new to the profile is first brought into view as a whole: this comes after it
  if (r.place) { const { place } = r; window.setTimeout(() => { if (useMark.getState().mark?.key === place.key) centreOn(place); }, 200); }
}

function run(a: CheckAction) {
  const s = useStore.getState();
  if (a.do === 'terrain') { void fillElevations(); retryClearance(); }
  else if (a.do === 'dialog') setLayout({ dialog: a.dialog });
  else if (confirm(a.ask)) s[a.do](a.id);
}

// ------------------------------------------------------------------ accepting

/** Nothing is drawn or worked out from an acceptance, so this leaves out what setDesign does for the wires. */
function putAccepted(design: ReturnType<typeof useStore.getState>['design'], focus: string) {
  setActiveDesign(design);
  useStore.setState({ design });
  // the row is drawn again somewhere else: the keyboard goes on there
  window.setTimeout(() => document.querySelector<HTMLElement>(`.checks [data-accept="${CSS.escape(focus)}"]`)?.focus());
}
const undoAccept = (records: CheckRecord[]) => putAccepted(takeBack(useStore.getState().design, records.map((r) => r.key)), records[0].key);

/** Name and reason for one finding, or for several with the same result. */
function AcceptForm({ records, onClose }: { records: CheckRecord[]; onClose: () => void }) {
  const id = useId();
  const [d, setD] = useState(() => ({ by: lastName(useStore.getState().design), reason: '' }));
  const [tried, setTried] = useState(false);
  const [full, setFull] = useState(false);
  const box = useRef<HTMLFormElement>(null);
  const date = dayOf(new Date());
  const errors = tried ? acceptErrors(d) : {};
  useEffect(() => { box.current?.querySelector<HTMLElement>(d.by ? 'textarea' : 'input')?.focus(); box.current?.scrollIntoView({ block: 'nearest' }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const save = () => {
    const wrong = acceptErrors(d);
    if (wrong.by || wrong.reason) { setTried(true); box.current?.querySelector<HTMLElement>(wrong.by ? 'input' : 'textarea')?.focus(); return; }
    const next = acceptFindings(useStore.getState().design, records, d, date);
    if (!next) return setFull(true);
    onClose();
    putAccepted(next, records[0].key);
  };
  return (
    <form
      ref={box} className="chk-form" noValidate aria-label={records.length > 1 ? `Accept ${records.length} findings` : `Accept: ${records[0].what}`}
      onSubmit={(e) => { e.preventDefault(); save(); }} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
    >
      <label htmlFor={`${id}by`}>Name</label>
      <div>
        <input id={`${id}by`} maxLength={ACCEPT_MAX.by} value={d.by} aria-invalid={!!errors.by} aria-describedby={`${id}e1`} onChange={(e) => setD({ ...d, by: e.target.value })} />
        <span id={`${id}e1`} className="bad small">{errors.by}</span>
      </div>
      <label htmlFor={`${id}why`}>Reason</label>
      <div>
        <textarea id={`${id}why`} rows={2} maxLength={ACCEPT_MAX.reason} value={d.reason} aria-invalid={!!errors.reason} aria-describedby={`${id}e2`} onChange={(e) => setD({ ...d, reason: e.target.value })} />
        <span id={`${id}e2`} className="bad small">{errors.reason}</span>
      </div>
      <span>Date</span><span>{date}</span>
      <p className="muted small">The result stays as it is. {records.length > 1 ? 'Each one is' : 'It is'} open again when what was found changes.</p>
      {full && <p className="bad small" role="alert">A project keeps at most {ACCEPT_MAX.entries} accepted findings.</p>}
      <div className="info-actions chk-form-do">
        <button type="submit" className="primary">{records.length > 1 ? `Accept ${records.length}` : 'Accept'}</button>
        <button type="button" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

const said = (q: Accepted) => `${q.by}, ${q.date}, ${q.reason}`;

// ------------------------------------------------------------------ the panel

export const STATUS_TEXT: Record<CheckStatus, string> = { fail: 'Fail', warn: 'Warning', none: 'Not evaluated', pass: 'Pass' };
const SHOWN: OpenStatus[] = [...STATUSES, 'accepted'];
const SHOWN_TEXT: Record<OpenStatus, string> = { ...STATUS_TEXT, accepted: 'Accepted' };
const STATUS_ICON: Record<CheckStatus, IconName> = { fail: 'close', warn: 'warning', none: 'missing', pass: 'done' };
const SHOWN_ICON: Record<OpenStatus, IconName> = { ...STATUS_ICON, accepted: 'edit' };
/** Rows shown of a long group, and added by "Show more". */
const FIRST = 40;
const MORE = 100;

export function ChecksPanel() {
  const { checks, lines, pending } = useCheckList();
  const empty = useStore((s) => !Object.keys(s.structures).length);
  const accepted = useStore((s) => s.design.accepted);
  const [on, setOn] = useState<Record<OpenStatus, boolean>>({ fail: true, warn: true, none: true, pass: false, accepted: true });
  const [lineSet, setLine] = useState('');
  const [type, setType] = useState<CheckType | ''>('');
  const [shut, setShut] = useState<ReadonlySet<CheckType>>(new Set());
  const line = lines.some((l) => l.key === lineSet) ? lineSet : '';
  const picked = useMemo(() => checks.filter((c) => (!line || !c.line || c.line === line || (!!c.other && !!lines.find((l) => l.key === line)?.spans.includes(c.other))) && (!type || c.type === type)), [checks, lines, line, type]);
  const count = useMemo(() => countOpen(picked, accepted), [picked, accepted]);
  const groups = useMemo(() => groupOpen(picked.filter((c) => on[acceptance(c, accepted).now ? 'accepted' : c.status]), accepted), [picked, on, accepted]);
  const lost = useMemo(() => (pending ? [] : lostAcceptances(accepted, checks)), [pending, accepted, checks]);
  const types = useMemo(() => new Set(checks.map((c) => c.type)), [checks]);
  if (empty || (!pending && !checks.length)) return <p className="dock-empty">Nothing to check yet. Structures and spans are checked as you build.</p>;
  const clean = !pending && checks.every((c) => c.status === 'pass');
  return (
    <div className="checks">
      <div className="chk-bar">
        <div className="chk-counts" role="group" aria-label="Show results">
          {SHOWN.map((s) => (
            <button key={s} className={`btn chk-toggle ${s}`} aria-pressed={on[s]} title={`${on[s] ? 'Hide' : 'Show'}: ${SHOWN_TEXT[s]}`} onClick={() => setOn({ ...on, [s]: !on[s] })}>
              <Icon name={SHOWN_ICON[s]} />{SHOWN_TEXT[s]} <b>{count[s]}</b>
            </button>
          ))}
        </div>
        <label>Line
          <select value={line} onChange={(e) => setLine(e.target.value)}>
            <option value="">All lines</option>
            {lines.map((l) => <option key={l.key} value={l.key}>{l.name}</option>)}
          </select>
        </label>
        <label>Check
          <select value={type} onChange={(e) => setType(e.target.value as CheckType | '')}>
            <option value="">All checks</option>
            {(Object.keys(CHECK_TYPES) as CheckType[]).filter((t) => types.has(t) || t === type).map((t) => <option key={t} value={t}>{CHECK_TYPES[t]}</option>)}
          </select>
        </label>
        {pending && <span className="waiting" role="status">Checking the changes…</span>}
      </div>
      {clean && <p className="chk-clean"><Icon name="done" className="ok" /> No problems found. {checks.length} checks passed.</p>}
      {!groups.length && !clean && !pending && <p className="muted">Nothing to show with these filters.</p>}
      {groups.map((g) => (
        <Group key={g.type} group={g} open={!shut.has(g.type)} onOpen={(open) => setShut((q) => { const n = new Set(q); if (open) n.delete(g.type); else n.add(g.type); return n; })} />
      ))}
      {lost.length > 0 && (
        <p className="chk-lost small">
          {lost.length === 1 ? '1 accepted finding is' : `${lost.length} accepted findings are`} no longer in the results: what it was about was removed, or is no longer checked.{' '}
          <button className="btn" onClick={() => { if (confirm(`Remove ${lost.length === 1 ? 'this acceptance' : `these ${lost.length} acceptances`}?`)) putAccepted(takeBack(useStore.getState().design, lost), ''); }}>Remove</button>
        </p>
      )}
      <p className="muted small">This panel is a design aid. An engineer has to review the design and these results before they are used.</p>
    </div>
  );
}

function Group({ group: { type, count, accepted, rows }, open, onOpen }: { group: ReturnType<typeof groupOpen>[number]; open: boolean; onOpen: (open: boolean) => void }) {
  return (
    <section className="chk-group" aria-label={CHECK_TYPES[type]}>
      <h4>
        <button aria-expanded={open} onClick={() => onOpen(!open)}>
          <Icon name="chevron" turn={open ? 'down' : undefined} />{CHECK_TYPES[type]}
          <span className="muted">{[...STATUSES.filter((s) => count[s]).map((s) => `${count[s]} ${STATUS_TEXT[s].toLowerCase()}`), ...(accepted ? [`${accepted} accepted`] : [])].join(', ')}</span>
        </button>
      </h4>
      {open && <Rows rows={rows} />}
    </section>
  );
}

function Rows({ rows }: { rows: CheckRow[] }) {
  const [max, setMax] = useState(FIRST);
  return (
    <>
      <ul>{rows.slice(0, max).map((r) => (r.records.length > 1 ? <Merged key={r.key} records={r.records} /> : <Row key={r.key} r={r.records[0]} />))}</ul>
      {rows.length > max && <button className="btn chk-more" onClick={() => setMax(max + MORE)}>Show more ({rows.length - max} left)</button>}
    </>
  );
}

const State = ({ s }: { s: CheckStatus }) => <span className={`chk-state ${s}`}><Icon name={STATUS_ICON[s]} />{STATUS_TEXT[s]}</span>;
const NAMES = 4;

/** The same reason for several objects, as one row that opens to a row for each. */
function Merged({ records }: { records: CheckRecord[] }) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const accepted = useStore((s) => s.design.accepted);
  const { status, type, action, reason, detail } = records[0];
  // rows are made so that either all of them are accepted, by the same person for the same reason, or none is
  const { now } = acceptance(records[0], accepted);
  const before = now ? 0 : records.filter((r) => acceptance(r, accepted).old).length;
  const names = records.slice(0, NAMES).map((r) => r.name ?? r.what).join(', ');
  const rows = useMemo(() => (open ? records.map((r) => ({ key: r.key, records: [r] })) : []), [open, records]);
  return (
    <li className="chk">
      <State s={status} />
      <div className="chk-main">
        <div className="chk-what">{records.length} with the same result: {CHECK_TYPES[type].toLowerCase()}</div>
        <div className="muted">{reason ?? detail}</div>
        <div className="small">{names}{records.length > NAMES && ` and ${records.length - NAMES} more`}</div>
        {now && <div className="chk-accepted"><Icon name="edit" />Accepted by {said(now)}</div>}
        {before > 0 && <div className="chk-accepted small"><Icon name="edit" />{before} of them {before === 1 ? 'was' : 'were'} accepted before, for other values</div>}
      </div>
      <div className="chk-do">
        {action && records.every((r) => r.action?.do === action.do && r.action.text === action.text) && !('id' in action) && <button className="btn" onClick={() => run(action)}>{action.text}</button>}
        {now ? <button className="btn" data-accept={records[0].key} onClick={() => undoAccept(records)}>Take back all {records.length}</button>
          : canAccept(records[0]) && <button className="btn" data-accept={records[0].key} aria-expanded={asking} onClick={() => setAsking(!asking)}>Accept all {records.length}</button>}
        <button className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close the list' : `Show all ${records.length}`}</button>
      </div>
      {asking && !now && <AcceptForm records={records} onClose={() => setAsking(false)} />}
      {open && <div className="chk-inner"><Rows rows={rows} /></div>}
    </li>
  );
}

const Row = memo(function Row({ r }: { r: CheckRecord }) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const accepted = useStore((s) => s.design.accepted);
  const { now, old } = acceptance(r, accepted);
  const facts = [['Actual', r.actual], ['Allowed', r.allowed], ['Margin', r.margin], ['Governed by', r.governs], ['Source of the limit', r.source]].filter((f) => f[1]);
  return (
    <li className="chk">
      <State s={r.status} />
      <div className="chk-main">
        <div className="chk-what">{r.what}</div>
        <div className="muted">{r.detail}</div>
        {facts.length > 0 && <dl className="chk-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
        {now && <div className="chk-accepted"><Icon name="edit" />Accepted by {said(now)}</div>}
        {old && <div className="chk-accepted"><Icon name="edit" />Open again. Accepted before for other values: {said(old)}</div>}
        <button className="chk-how" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="chevron" turn={open ? 'down' : undefined} />How it was worked out</button>
        {open && <ol className="chk-steps">{r.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}
      </div>
      <div className="chk-do">
        {(r.sel || r.place) && <button className="btn" aria-label={`Go to ${r.name ?? r.what}`} onClick={() => goTo(r)}><Icon name="locate" />Go to</button>}
        {r.action && <button className="btn" onClick={() => run(r.action!)}>{r.action.text}</button>}
        {now ? <button className="btn" data-accept={r.key} aria-label={`Take back the acceptance of ${r.name ?? r.what}`} onClick={() => undoAccept([r])}>Take back</button>
          : canAccept(r) && <button className="btn" data-accept={r.key} aria-expanded={asking} aria-label={`Accept: ${r.what}`} onClick={() => setAsking(!asking)}>Accept</button>}
      </div>
      {asking && !now && canAccept(r) && <AcceptForm records={[r]} onClose={() => setAsking(false)} />}
    </li>
  );
});
