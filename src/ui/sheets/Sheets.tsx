import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import logo from '../../assets/logo.png';
import { isPaper, PaperId, PAPERS } from '../../core/sheetInfo';
import { Changed, endsOf, isChanged, issueText, lastNo, putSet } from '../../core/sheetSets';
import { useStore } from '../../core/store';
import { sampleTerrain } from '../../core/terrain';
import type { Span, Structure } from '../../core/types';
import type { NotedProfile } from '../../network/lineNotes';
import { openMenu } from '../ContextMenu';
import { Icon } from '../Icons';
import { hotValues } from '../profile/at';
import type { PlacedCrossing } from '../profile/draw';
import { AllSets, IssueState } from './AllSets';
import { Layouts } from './Layouts';
import { Page, planSheets } from './plan';
import { changesInParts, drawnLine, issueNow, lineOf, SheetProject, withoutElev } from './setFacts';
import { SheetDetails } from './SheetDetails';
import { SheetSetDialog } from './SheetSetDialog';
import { LOGO_ERROR, LOGO_TYPES, smallLogo } from './logo';
import { fileName, loadCad, readLogos, readSheet, saveFile, sheetsFile } from './sheetsDwg';
import { logoSpace, SheetProps, SheetSvg } from './SheetSvg';
import './sheets.css';

// The line profile cut into numbered sheets: previews on screen, and the same
// drawings printed (or saved as PDF) by the browser, or downloaded as an AutoCAD drawing.

const H_SCALES = [1000, 2000, 2500, 4000, 5000, 10000];
const V_SCALES = [200, 250, 400, 500, 1000];
const ratio = (n: number) => `1:${n.toLocaleString('en-US')}`;

function ScaleSelect({ label, value, fit, list, onChange }: { label: string; value: number; fit: string; list: number[]; onChange: (n: number) => void }) {
  // a project file may hold a scale that is not in the list
  const all = value && !list.includes(value) ? [...list, value].sort((a, b) => a - b) : list;
  return (
    <label>{label}{' '}
      <select value={value} onChange={(e) => onChange(Number(e.target.value))}>
        <option value={0}>{fit}</option>
        {all.map((n) => <option key={n} value={n}>{ratio(n)}</option>)}
      </select>
    </label>
  );
}

type Drawing = Omit<SheetProps, 'i' | 'onReady'>;

/** `profile` and `crossings` are those at the most sag, which the sheets are drawn at. */
export function SheetsView({ profile: opened, structures, spans, crossings: openedCrossings }: { profile: NotedProfile; structures: Record<string, Structure>; spans: Record<string, Span>; crossings: PlacedCrossing[] }) {
  const info = useStore((s) => s.sheet);
  const setSheet = useStore((s) => s.setSheet);
  const crs = useStore((s) => s.crs);
  const design = useStore((s) => s.design);
  const manual = useStore((s) => s.crossings);
  const zones = useStore((s) => s.zones);
  const notes = useStore((s) => s.notes);
  const ground = useStore((s) => s.ground);
  const explorer = useStore((s) => s.explorer);
  const { scaleH, scaleV, paper, hide } = info;
  const project: SheetProject = { structures, spans, crossings: manual, zones, notes, ground, design, crs, explorer };
  const span = opened.spans[0].id;
  /** The line as the project keeps it: its name and its set. A new one with every change to what the sheets show. */
  const mine = useMemo(() => lineOf(span, info, project), [span, info, structures, spans, manual, zones, notes, ground, design, crs, explorer]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = mine?.set;
  const [win, setWin] = useState<'details' | 'set' | 'layouts' | 'all' | null>(null);
  // a closed line is opened from the span that was clicked; its set counts from one beginning, whichever that is
  const fixed = !!set || win === 'set';
  const own = useMemo(() => (fixed && mine && mine.line.route.join() !== opened.stations.map((s) => s.id).join() ? drawnLine(mine.line, project, (lng, lat) => sampleTerrain({ lng, lat })) : null), [fixed, mine, opened]); // eslint-disable-line react-hooks/exhaustive-deps
  const profile = own?.profile ?? opened;
  const crossings = own?.crossings ?? openedCrossings;
  const plan = useMemo(() => planSheets(profile, crossings, { scaleH, scaleV, paper, hide }, set), [profile, crossings, scaleH, scaleV, paper, hide, set]);
  /** What is being printed: a copy, so changes made meanwhile don't mix into the set. */
  const [job, setJob] = useState<Drawing | null>(null);
  /** Sheets printed without their map picture. */
  const [missing, setMissing] = useState(0);
  /** The same for the AutoCAD drawing, with the number of sheets drawn so far. */
  const [cad, setCad] = useState<Drawing | null>(null);
  const [cadStep, setCadStep] = useState(0);
  const [cadFailed, setCadFailed] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const logoFile = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // whether what was issued still holds: looked at when nothing has changed for a moment, so moving a structure stays quick
  const [looked, setLooked] = useState<{ at: typeof mine; changed: Changed } | null>(null);
  useEffect(() => {
    if (!mine?.set?.issued) return;
    let live = true;
    const t = window.setTimeout(() => void changesInParts(mine, info, project, () => !live).then((q) => { if (live && q != null) setLooked({ at: mine, changed: q }); }), 600);
    return () => { live = false; window.clearTimeout(t); };
  }, [mine]); // eslint-disable-line react-hooks/exhaustive-deps
  const looking = !!set?.issued && looked?.at !== mine;
  const changed: Changed = set?.issued && !looking ? looked!.changed : false;
  const mark = useMemo(() => {
    if (!set?.printMark || !set.issued || changed === false) return undefined;
    const text = `CHANGED SINCE IT WAS ISSUED ON ${issueText(set.issued).toUpperCase()}`;
    return (i: number) => (isChanged(changed, i) ? text : null);
  }, [set, changed]);
  const drawing: Drawing = {
    mark, plan, info, crs, design, hot: hotValues(profile, spans), profile, structures, spans, crossings,
  };
  const n = plan.sheets.length;

  const print = () => { setMissing(0); setJob(drawing); };
  const done = useCallback(() => setJob(null), []);
  const download = () => { setCadFailed(false); setCadStep(0); setCad(drawing); };
  const issue = () => {
    if (!mine) return;
    const missing = withoutElev(mine.line, project);
    if (missing && !confirm(`The ground elevation of ${missing} structure${missing === 1 ? ' is' : 's are'} not known yet. The sheets will count as changed once ${missing === 1 ? 'it is' : 'they are'} read. Mark as issued anyway?`)) return;
    const issued = issueNow(mine, info, project, new Date());
    if (typeof issued === 'string') return alert(issued);
    if (set?.issued && !confirm(`These sheets were issued on ${issueText(set.issued)}. Replace this with ${issueText(issued)}?`)) return;
    const ends = endsOf(mine.line);
    setSheet({ sets: putSet(info.sets, mine.line, { ...(set ? { ...set, ends: ends.ends } : ends), line: mine.at, issued }, set) });
  };
  const pickLogo = async (f?: File) => {
    if (!f) return;
    try {
      setSheet({ clientLogo: await smallLogo(f) });
      setLogoError(false);
    } catch {
      setLogoError(true);
    }
  };
  const askLogo = useCallback(() => logoFile.current?.click(), []);
  const cadDone = useCallback((ok: boolean) => { setCad(null); setCadFailed(!ok); }, []);
  return (
    <div className="sheets">
      <div className="sheet-bar">
        <span className="sheet-count"><b>{n}</b> sheet{n === 1 ? '' : 's'} · {plan.page.id} landscape</span>
        <label title="Larger paper shows more of the line at the same scale. Texts, tables and the title block keep their size">Paper{' '}
          <select value={plan.page.id} onChange={(e) => { if (isPaper(e.target.value)) setSheet({ paper: e.target.value === 'A3' ? undefined : e.target.value }); }}>
            {(Object.keys(PAPERS) as PaperId[]).map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        {set?.length
          ? <span title="The sheet set of this line has a length for each sheet">Horizontal {ratio(plan.scaleH)}, by the sheet set</span>
          : <ScaleSelect label="Horizontal" value={scaleH} fit={`Fit ${plan.page.id} (about 1:3,300)`} list={H_SCALES} onChange={(v) => setSheet({ scaleH: v })} />}
        <ScaleSelect label="Vertical" value={scaleV} fit={scaleV ? 'Fit' : `Fit (${ratio(plan.scaleV)})`} list={V_SCALES} onChange={(v) => setSheet({ scaleV: v })} />
        <button className="btn" aria-haspopup="menu" title="The title block, the sheets of this line and of all lines, and saved layouts" onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          openMenu({ x: r.left, y: r.bottom + 4 }, [
            { icon: 'properties', label: 'Sheet details: title block, revisions, tables…', run: () => setWin('details') },
            { icon: 'sheets', label: 'Sheet set of this line: stretch, numbers…', off: mine ? undefined : 'This line cannot be found in the project', run: () => setWin('set') },
            { icon: 'layers', label: 'All sheet sets of the project…', run: () => setWin('all') },
            { icon: 'copy', label: 'Layouts: saved paper, scales, texts…', run: () => setWin('layouts') },
          ]);
        }}>Set up sheets <Icon name="chevron" turn="down" /></button>
        <button className="btn" disabled={!mine || looking || (!!set?.issued && changed === false)} onClick={issue} title={set?.issued && changed === false ? 'Nothing changed since these sheets were issued' : 'Keep today and the last revision as the issue of these sheets'}>Mark as issued</button>
        <button className="btn sheet-print-btn" disabled={!!job || !!cad || (looking && !!set?.printMark)} onClick={print} title="In the print window, choose a printer or Save as PDF">{job ? 'Preparing sheets…' : 'Print or save as PDF'}</button>
        <button className="btn" disabled={!!job || !!cad || (looking && !!set?.printMark)} onClick={download} title="All sheets as one AutoCAD drawing (.dwg), side by side, 1 unit = 1 mm on paper. The satellite picture is left out.">
          {!cad ? 'Download DWG' : cadStep < n ? `Drawing sheet ${cadStep + 1} of ${n}…` : 'Writing DWG…'}
        </button>
        {set?.issued && <span className="sheet-issued" role="status">{looking ? <span className="muted">Looking for changes since the issue…</span> : <IssueState q={{ issued: set.issued, changed }} />}</span>}
        <span className="sheet-warn" role="status">
          {plan.problem && <span>{plan.problem}</span>}
          {plan.of < lastNo(set, n) && <span>The total number of sheets, {plan.of}, is smaller than the number of the last sheet, {lastNo(set, n)}. Change it in Set up sheets, Sheet set.</span>}
          {plan.tooTall && <span>The line is too high for this vertical scale, so the top is cut off. Choose Fit.</span>}
          {missing > 0 && <span>The satellite picture did not load on {missing} sheet{missing === 1 ? '' : 's'}. Check the internet connection and print again.</span>}
          {logoError && <span>{LOGO_ERROR}</span>}
          {cadFailed && <span>The DWG could not be made. Please try again.</span>}
        </span>
      </div>
      <div className="sheet-list" ref={list}>
        {plan.sheets.map((_, i) => <Preview key={i} i={i} root={list} drawing={drawing} onLogo={askLogo} changed={isChanged(changed, i)} />)}
      </div>
      <input ref={logoFile} type="file" accept={LOGO_TYPES} aria-label="Client logo file" hidden onChange={(e) => { void pickLogo(e.target.files?.[0]); e.target.value = ''; }} />
      {win === 'details' && <SheetDetails onClose={() => setWin(null)} />}
      {win === 'layouts' && <Layouts onClose={() => setWin(null)} />}
      {win === 'all' && <AllSets onClose={() => setWin(null)} />}
      {win === 'set' && mine && <SheetSetDialog line={mine.line} at={mine.at} name={mine.name} set={set} profile={profile} crossings={crossings} onClose={() => setWin(null)} />}
      {job && <PrintJob drawing={job} onMissing={setMissing} onDone={done} />}
      {cad && <DwgJob drawing={cad} onStep={setCadStep} onDone={cadDone} />}
    </div>
  );
}

const share = (n: number, of: number) => `${(n / of) * 100}%`;
const logoAt = (page: Page) => { const q = logoSpace(page); return { left: share(q.x, page.w), top: share(q.y, page.h), width: share(q.w, page.w), height: share(q.h, page.h) }; };
/** Larger paper is shown larger, so its texts can be read as well. */
const cardSize = (page: Page) => (page.id === 'A3' ? undefined : { minWidth: Math.round((760 * page.w) / 420), maxWidth: Math.round((1500 * page.w) / 420) });

/** One sheet on screen, drawn only while it is near the visible part of the list. */
function Preview({ i, root, drawing, changed, onLogo }: { changed: boolean; i: number; root: React.RefObject<HTMLDivElement>; drawing: Drawing; onLogo: () => void }) {
  const box = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const io = new IntersectionObserver((seen) => setNear(seen[seen.length - 1].isIntersecting), { root: root.current, rootMargin: '600px 0px' });
    io.observe(box.current!);
    return () => io.disconnect();
  }, [root]);
  const { page, sheets, of } = drawing.plan;
  const s = sheets[i];
  return (
    <figure className={changed ? 'sheet-card changed' : 'sheet-card'} ref={box} style={cardSize(page)}>
      <div className="sheet-paper" style={{ aspectRatio: `${page.w} / ${page.h}` }}>
        {near && <SheetSvg i={i} {...drawing} />}
        {/* only on screen: the printed sheet and the DWG are drawn apart from this */}
        {near && (
          <button className={drawing.info.clientLogo ? 'sheet-logo-spot has' : 'sheet-logo-spot'} style={logoAt(page)} onClick={onLogo} title={drawing.info.clientLogo ? 'Change the client logo (PNG or JPG)' : 'Add the client logo (PNG or JPG)'}>
            <span>{drawing.info.clientLogo ? 'Change logo' : 'Add logo'}</span>
          </button>
        )}
      </div>
      <figcaption>Sheet {s.no} of {of} · station {Math.round(s.x0)} to {Math.round(s.x1)} m{changed && <b className="bad"> · <Icon name="warning" /> Changed since issued</b>}</figcaption>
    </figure>
  );
}

/** Give up on the map pictures when no more have arrived for this long (ms). */
const PATIENCE = 20_000;
/** Sheets drawn at the same time while preparing. */
const AT_ONCE = 4;
// The app's own page never scrolls and hides what doesn't fit; on paper it has to flow.
const printCss = (page: Page) => `@page { size: ${page.w}mm ${page.h}mm; margin: 0; }
@media print {
  html, body { height: auto !important; overflow: visible !important; margin: 0 !important; background: #fff !important; }
  body > :not(.sheet-print) { display: none !important; }
}`;

function namesOf({ profile }: Drawing) {
  const s = useStore.getState();
  return { project: s.projects.find((p) => p.id === s.projectId)?.name ?? 'Project', from: profile.stations[0].tag, to: profile.stations[profile.stations.length - 1].tag };
}

function PrintJob({ drawing, onMissing, onDone }: { drawing: Drawing; onMissing: (n: number) => void; onDone: () => void }) {
  const n = drawing.plan.sheets.length;
  const box = useRef<HTMLDivElement>(null);
  /** Whether the map picture of each finished sheet loaded. */
  const [results, setResults] = useState<Record<number, boolean>>({});
  const [late, setLate] = useState(false);
  const settled = Object.keys(results).length;
  const ready = useCallback((i: number, ok: boolean) => setResults((r) => ({ ...r, [i]: ok })), []);

  useEffect(() => {
    const t = window.setTimeout(() => setLate(true), PATIENCE);
    return () => window.clearTimeout(t);
  }, [settled]);

  const go = late || settled === n;
  useEffect(() => {
    if (!go) return;
    let live = true;
    const style = document.createElement('style');
    const { page, set } = drawing.plan;
    style.textContent = printCss(page);
    const title = document.title;
    void (async () => {
      // the pictures have to be decoded, or the first pages can print without them
      const urls = new Set([...box.current!.querySelectorAll('image')].map((el) => el.href.baseVal));
      const decoded = Promise.all([...urls].map((src) => { const img = new Image(); img.src = src; return img.decode().catch(() => undefined); }));
      await Promise.race([decoded, new Promise((r) => window.setTimeout(r, 5000))]);
      await new Promise((r) => window.setTimeout(r, 100));
      if (!live) return;
      onMissing(n - Object.values(results).filter(Boolean).length);
      document.head.append(style);
      window.addEventListener('afterprint', onDone);
      // the browser offers the title of the page as the name of a PDF
      if (page.id !== 'A3' || set) document.title = fileName(namesOf(drawing), page);
      window.print();
    })();
    return () => {
      live = false;
      style.remove();
      document.title = title;
      window.removeEventListener('afterprint', onDone);
    };
  }, [go]); // eslint-disable-line react-hooks/exhaustive-deps

  // a few at a time, so a long line does not freeze the page
  const shown = go ? n : Math.min(n, settled + AT_ONCE);
  return createPortal(
    <div className="sheet-print" ref={box} aria-hidden="true" style={{ '--paper-w': `${drawing.plan.page.w}mm`, '--paper-h': `${drawing.plan.page.h}mm` } as React.CSSProperties}>
      {drawing.plan.sheets.slice(0, shown).map((_, i) => <div key={i} className="sheet-page"><SheetSvg i={i} {...drawing} onReady={ready} /></div>)}
    </div>,
    document.body,
  );
}

/** Lets the page redraw and answer clicks between two pieces of work. */
const breathe = () => new Promise((r) => window.setTimeout(r, 0));

/** Draws the sheets one after another out of sight and reads each into the AutoCAD drawing. */
function DwgJob({ drawing, onStep, onDone }: { drawing: Drawing; onStep: (n: number) => void; onDone: (ok: boolean) => void }) {
  const n = drawing.plan.sheets.length;
  const box = useRef<HTMLDivElement>(null);
  const parts = useRef<ReturnType<typeof readSheet>[]>([]);
  const logos = useRef<Awaited<ReturnType<typeof readLogos>>>(new Map());
  /** The sheet being drawn; none until the CAD library is here. */
  const [i, setI] = useState(-1);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const cad = await loadCad();
        if (i < 0) logos.current = await readLogos([logo, drawing.info.clientLogo].filter(Boolean));
        // a sheet stays too short a time for its satellite picture to be asked for
        await breathe();
        if (!live) return;
        if (i >= 0 && i < n) parts.current[i] = readSheet(cad, box.current!.querySelector('svg')!, logos.current, drawing.plan.page, drawing.plan.sheets[i].right);
        if (i < n) { onStep(i + 1); setI(i + 1); return; }
        const file = await sheetsFile(cad, parts.current, drawing.plan.page);
        if (!live) return;
        saveFile(file, fileName(namesOf(drawing), drawing.plan.page));
        onDone(true);
      } catch {
        if (live) onDone(false);
      }
    })();
    return () => { live = false; };
  }, [i]); // eslint-disable-line react-hooks/exhaustive-deps

  return createPortal(
    <div hidden ref={box} aria-hidden="true">{i >= 0 && i < n && <SheetSvg key={i} i={i} {...drawing} />}</div>,
    document.body,
  );
}
