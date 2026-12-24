import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import logo from '../../assets/logo.png';
import { useStore } from '../../core/store';
import type { Span, Structure } from '../../core/types';
import type { Profile } from '../../network/profile';
import { hotValues } from '../profile/at';
import type { PlacedCrossing } from '../profile/draw';
import { planSheets } from './plan';
import { SheetDetails } from './SheetDetails';
import { LOGO_ERROR, LOGO_TYPES, smallLogo } from './logo';
import { loadCad, readLogos, readSheet, saveFile, sheetsFile } from './sheetsDwg';
import { LOGO_SPACE, SheetProps, SheetSvg } from './SheetSvg';
import './sheets.css';

// The line profile cut into numbered A3 sheets: previews on screen, and the same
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
export function SheetsView({ profile, structures, spans, crossings }: { profile: Profile; structures: Record<string, Structure>; spans: Record<string, Span>; crossings: PlacedCrossing[] }) {
  const info = useStore((s) => s.sheet);
  const setSheet = useStore((s) => s.setSheet);
  const crs = useStore((s) => s.crs);
  const design = useStore((s) => s.design);
  const { scaleH, scaleV } = info;
  const plan = useMemo(() => planSheets(profile, crossings, { scaleH, scaleV }), [profile, crossings, scaleH, scaleV]);
  const [details, setDetails] = useState(false);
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
  const drawing: Drawing = { plan, info, crs, design, hot: hotValues(profile, spans), profile, structures, spans, crossings };
  const n = plan.sheets.length;

  const print = () => { setMissing(0); setJob(drawing); };
  const done = useCallback(() => setJob(null), []);
  const download = () => { setCadFailed(false); setCadStep(0); setCad(drawing); };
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
        <span className="sheet-count"><b>{n}</b> sheet{n === 1 ? '' : 's'} · A3 landscape</span>
        <ScaleSelect label="Horizontal" value={scaleH} fit="Fit A3 (about 1:3,300)" list={H_SCALES} onChange={(v) => setSheet({ scaleH: v })} />
        <ScaleSelect label="Vertical" value={scaleV} fit={scaleV ? 'Fit' : `Fit (${ratio(plan.scaleV)})`} list={V_SCALES} onChange={(v) => setSheet({ scaleV: v })} />
        <button className="btn" onClick={() => setDetails(true)}>Sheet details</button>
        <button className="btn sheet-print-btn" disabled={!!job || !!cad} onClick={print} title="In the print window, choose a printer or Save as PDF">{job ? 'Preparing sheets…' : 'Print or save as PDF'}</button>
        <button className="btn" disabled={!!job || !!cad} onClick={download} title="All sheets as one AutoCAD drawing (.dwg), side by side, 1 unit = 1 mm on paper. The satellite picture is left out.">
          {!cad ? 'Download DWG' : cadStep < n ? `Drawing sheet ${cadStep + 1} of ${n}…` : 'Writing DWG…'}
        </button>
        <span className="sheet-warn" role="status">
          {plan.tooTall && <span>The line is too high for this vertical scale, so the top is cut off. Choose Fit.</span>}
          {missing > 0 && <span>The satellite picture did not load on {missing} sheet{missing === 1 ? '' : 's'}. Check the internet connection and print again.</span>}
          {logoError && <span>{LOGO_ERROR}</span>}
          {cadFailed && <span>The DWG could not be made. Please try again.</span>}
        </span>
      </div>
      <div className="sheet-list" ref={list}>
        {plan.sheets.map((_, i) => <Preview key={i} i={i} root={list} drawing={drawing} onLogo={askLogo} />)}
      </div>
      <input ref={logoFile} type="file" accept={LOGO_TYPES} aria-label="Client logo file" hidden onChange={(e) => { void pickLogo(e.target.files?.[0]); e.target.value = ''; }} />
      {details && <SheetDetails onClose={() => setDetails(false)} />}
      {job && <PrintJob drawing={job} onMissing={setMissing} onDone={done} />}
      {cad && <DwgJob drawing={cad} onStep={setCadStep} onDone={cadDone} />}
    </div>
  );
}

const share = (n: number, of: number) => `${(n / of) * 100}%`;
const LOGO_AT = { left: share(LOGO_SPACE.x, 420), top: share(LOGO_SPACE.y, 297), width: share(LOGO_SPACE.w, 420), height: share(LOGO_SPACE.h, 297) };

/** One sheet on screen, drawn only while it is near the visible part of the list. */
function Preview({ i, root, drawing, onLogo }: { i: number; root: React.RefObject<HTMLDivElement>; drawing: Drawing; onLogo: () => void }) {
  const box = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const io = new IntersectionObserver((seen) => setNear(seen[seen.length - 1].isIntersecting), { root: root.current, rootMargin: '600px 0px' });
    io.observe(box.current!);
    return () => io.disconnect();
  }, [root]);
  const s = drawing.plan.sheets[i];
  return (
    <figure className="sheet-card" ref={box}>
      <div className="sheet-paper">
        {near && <SheetSvg i={i} {...drawing} />}
        {/* only on screen: the printed sheet and the DWG are drawn apart from this */}
        {near && (
          <button className={drawing.info.clientLogo ? 'sheet-logo-spot has' : 'sheet-logo-spot'} style={LOGO_AT} onClick={onLogo} title={drawing.info.clientLogo ? 'Change the client logo (PNG or JPG)' : 'Add the client logo (PNG or JPG)'}>
            <span>{drawing.info.clientLogo ? 'Change logo' : 'Add logo'}</span>
          </button>
        )}
      </div>
      <figcaption>Sheet {i + 1} of {drawing.plan.sheets.length} · station {Math.round(s.x0)} to {Math.round(s.x1)} m</figcaption>
    </figure>
  );
}

/** Give up on the map pictures when no more have arrived for this long (ms). */
const PATIENCE = 20_000;
/** Sheets drawn at the same time while preparing. */
const AT_ONCE = 4;
// The app's own page never scrolls and hides what doesn't fit; on paper it has to flow.
const PRINT_CSS = `@page { size: 420mm 297mm; margin: 0; }
@media print {
  html, body { height: auto !important; overflow: visible !important; margin: 0 !important; background: #fff !important; }
  body > :not(.sheet-print) { display: none !important; }
}`;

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
    style.textContent = PRINT_CSS;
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
      window.print();
    })();
    return () => {
      live = false;
      style.remove();
      window.removeEventListener('afterprint', onDone);
    };
  }, [go]); // eslint-disable-line react-hooks/exhaustive-deps

  // a few at a time, so a long line does not freeze the page
  const shown = go ? n : Math.min(n, settled + AT_ONCE);
  return createPortal(
    <div className="sheet-print" ref={box} aria-hidden="true">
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
        if (i >= 0 && i < n) parts.current[i] = readSheet(cad, box.current!.querySelector('svg')!, logos.current);
        if (i < n) { onStep(i + 1); setI(i + 1); return; }
        const file = await sheetsFile(cad, parts.current);
        if (!live) return;
        const s = useStore.getState();
        const { stations } = drawing.profile;
        saveFile(file, { project: s.projects.find((p) => p.id === s.projectId)?.name ?? 'Project', from: stations[0].tag, to: stations[stations.length - 1].tag });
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
