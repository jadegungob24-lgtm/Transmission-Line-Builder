import { memo } from 'react';
import logo from '../../assets/logo.png';
import type { CrsId } from '../../core/crs';
import { ISO_CAPS, ISO_DROP, ISO_FONT, isoWidth } from '../../core/isocpeur';
import { LAND_USE_LABEL, LAND_USES, LineDesign, LandUse } from '../../core/lineDesign';
import { MAX_REVISIONS, SheetInfo, tableRows } from '../../core/sheetInfo';
import type { Span, Structure } from '../../core/types';
import { NOTE_LABEL, NotedProfile, NoteKind, tooClose } from '../../network/lineNotes';
import type { Profile } from '../../network/profile';
import { groundText, HotValues } from '../profile/at';
import { blocksHeight, CAD, Frame, Grid, layoutBlocks, modelDash, PAPER, PlacedCrossing, ProfileLayers, StructureBlocks, textW } from '../profile/draw';
import { MapStrip } from '../profile/MapStrip';
import { kindsOf, NoteSwatch } from '../profile/notes';
import { bandRows, UseSwatch, ZoneBand, zoneRuns } from '../profile/zones';
import { DRAW, SheetPlan, U, ZONE_LANES } from './plan';
import { clearanceRows, conductorRows, sagRows, towerRows } from './tables';

// One A3 sheet, drawn in millimetres: structure data, profile and map strip on the
// left, the engineer's tables and the legend on the right, the title block below.

const INK = { stroke: '#000', strokeWidth: 0.18, fill: 'none' };
const THIN = { stroke: '#000', strokeWidth: 0.1, fill: 'none' };

export interface SheetProps {
  /** Which sheet of the plan, from 0. */
  i: number;
  plan: SheetPlan;
  info: SheetInfo;
  crs: CrsId;
  design: LineDesign;
  /** Whether hot values were entered; without them the wires hang at the everyday sag. */
  hot: HotValues;
  /** The line at its most sag, with its notes. */
  profile: NotedProfile;
  structures: Record<string, Structure>;
  spans: Record<string, Span>;
  crossings: PlacedCrossing[];
  /** The map picture is in place, or could not be loaded. */
  onReady?: (i: number, ok: boolean) => void;
}

const DRAWN: Record<HotValues, string> = {
  all: 'Conductors are drawn hot, at maximum temperature.',
  some: 'Conductors are drawn hot, at maximum temperature. Spans without a hot value are drawn at the everyday sag, and their clearance at maximum temperature is not checked.',
  none: 'Conductors are drawn at the everyday sag. No separate value for maximum temperature is set, so the clearance at maximum temperature is not checked.',
};

export const SheetSvg = memo(function SheetSvg({ i, plan, info, crs, design, hot, profile, structures, spans, crossings, onReady }: SheetProps) {
  const f: Frame = { ...plan.sheets[i], left: DRAW.left, right: DRAW.right, top: DRAW.top, bottom: DRAW.bottom, u: U, pal: PAPER };
  const blocks = layoutBlocks(f, profile, structures, crs, 2);
  const zones = zoneRuns(profile, ZONE_LANES);
  return (
    <svg className="sheet-svg" viewBox="0 0 420 297" role="img" aria-label={`Sheet ${i + 1} of ${plan.sheets.length}`} style={{ fontFamily: 'Arial, Helvetica, sans-serif' }}>
      <rect data-cad="skip" width={420} height={297} fill="#fff" />
      {blocks
        ? <StructureBlocks f={f} y={f.top - blocksHeight(blocks.lanes, U)} layout={blocks} />
        : <text x={f.left} y={f.top - 1.5} fontSize={U}>The structures are too close together to write their data at this scale.</text>}
      <Grid f={f} km={false} />
      <ProfileLayers f={f} p={profile} o={{ wires: true, clearance: true, crossings, lengths: true, foot: bandRows(zones) * U, notes: profile.notes, objectGap: design.objectGap }} />
      <ZoneBand f={f} runs={zones} />
      <MapStrip
        f={f} box={{ x: DRAW.left, y: DRAW.mapTop, w: DRAW.right - DRAW.left, h: DRAW.mapBottom - DRAW.mapTop }}
        p={profile} structures={structures} spans={spans} crossings={crossings} notes={profile.notes} px={onReady ? 7 : 4} onReady={onReady && ((ok) => onReady(i, ok))}
      />
      <text data-layer={CAD.scales} x={(DRAW.left + DRAW.right) / 2} y={DRAW.mapBottom + 4.4} fontSize={2.6} fontWeight={700} textAnchor="middle">
        {`SCALE H 1:${plan.scaleH.toLocaleString('en-US')}\u2003V 1:${plan.scaleV.toLocaleString('en-US')} (A3)`}
      </text>
      <text data-layer={CAD.scales} x={(DRAW.left + DRAW.right) / 2} y={DRAW.mapBottom + 7.8} fontSize={U} textAnchor="middle">{groundText(profile, f.x0, f.x1)}</text>
      <text data-layer={CAD.scales} x={(DRAW.left + DRAW.right) / 2} y={DRAW.mapBottom + 10.6} fontSize={U} textAnchor="middle">{DRAWN[hot]}</text>
      <SidePanel
        info={info} profile={profile} crossings={crossings} design={design} hot={hot} uses={LAND_USES.filter((u) => zones.some((z) => z.use === u))} kinds={kindsOf(profile.notes)}
        close={profile.notes?.placed.some((q) => tooClose(q, design.objectGap)) ? design.objectGap : undefined}
      />
      <TitleBlock info={info} no={i + 1} of={plan.sheets.length} />
      <rect data-layer={CAD.border} x={6} y={6} width={408} height={285} {...INK} strokeWidth={0.4} />
    </svg>
  );
});

// ------------------------------------------------------------------ text

/** Width on paper. Arial's capitals and bold are wider than the font textW measures. */
const arialW = (s: string, u: number, bold = false) => textW(s, u) * (bold ? 1.16 : 1.08);

/** Break a text into lines no wider than `w`; a word is only cut when it can't fit alone. */
function wrap(s: string, w: number, u: number, bold = false, wide = arialW): string[] {
  const out: string[] = [];
  for (const para of s.trim().split('\n')) {
    let line = '';
    for (let word of para.split(/\s+/)) {
      if (line && wide(`${line} ${word}`, u, bold) <= w) { line += ` ${word}`; continue; }
      if (line) out.push(line);
      while (word.length > 1 && wide(word, u, bold) > w) {
        let n = Math.max(1, Math.floor((word.length * w) / wide(word, u, bold)));
        while (n > 1 && wide(word.slice(0, n), u, bold) > w) n--;
        out.push(word.slice(0, n));
        word = word.slice(n);
      }
      line = word;
    }
    out.push(line);
  }
  return out;
}

// ------------------------------------------------------------------ side panel

const P = { x: 309.5, w: 102.5, top: 8.5, bottom: 263 };
const LEGEND_H = 54;
/** A line of the legend that is only there when used, such as the land uses. */
const EXTRA_H = 3.6;

interface Section { title: string; rows: string[][]; ruled: boolean; head?: boolean }
interface Laid extends Section { u: number; cols: number[]; cells: string[][][]; heights: number[]; h: number }

const sum = (a: number[]) => a.reduce((p, q) => p + q, 0);

/** Column widths, wrapped cells and row heights of a table, at text height `u` or smaller. */
function layTable(s: Section, u: number): Laid {
  const n = Math.max(...s.rows.map((r) => r.length));
  const pad = s.ruled ? 1.1 : 2; // of the text height
  const isHead = (r: string[]) => !!s.head && r === s.rows[0];
  // a lone cell in a wider table is a sub-heading across all columns
  const full = s.rows.filter((r) => r.length > 1 || n === 1);
  const width = (size: (c: string, bold: boolean) => number) => Array.from({ length: n }, (_, j) => Math.max(...full.map((r) => size(r[j] ?? '', isHead(r)))) + pad);
  const min = width((c, bold) => Math.min(20, Math.max(...c.split(/\s+/).map((q) => arialW(q, 1, bold)))));
  u = Math.min(u, P.w / sum(min));
  const least = min.map((c) => c * u);
  const want = width((c, bold) => arialW(c, 1, bold)).map((c) => c * u);
  let cols = want;
  if (sum(want) > P.w) {
    // too wide: only the widest columns give way, and none below its longest word
    let lo = 0;
    let hi = P.w;
    for (let k = 0; k < 30; k++) {
      const cap = (lo + hi) / 2;
      cols = want.map((c, j) => Math.max(least[j], Math.min(c, cap)));
      if (sum(cols) > P.w) hi = cap; else lo = cap;
    }
  } else if (s.ruled) cols = want.map((c) => c * (P.w / sum(want)));
  const cells = s.rows.map((r) => (r.length === 1 && n > 1
    ? [wrap(r[0], P.w - pad * u, u, isHead(r))]
    : r.map((c, j) => wrap(c, cols[j] - pad * u + 0.01, u, isHead(r)))));
  const heights = cells.map((r) => (Math.max(...r.map((c) => c.length)) * 1.15 + (s.ruled ? 0.5 : 0.2)) * u);
  return { ...s, u, cols, cells, heights, h: sum(heights) };
}

/** What the legend lists only when it is on the line. */
interface Used {
  uses: LandUse[];
  kinds: NoteKind[];
  /** The gap to keep (m), when something is closer than that. */
  close?: number;
}

function SidePanel({ info, profile, crossings, design, hot, uses, kinds, close }: { info: SheetInfo; profile: Profile; crossings: PlacedCrossing[]; design: LineDesign; hot: HotValues } & Used) {
  // what the engineer typed always wins; without it the sheet lists the project's own values
  const typed = (s: string, own: () => string[][]) => { const rows = tableRows(s); return rows.length ? rows : own(); };
  const sections: Section[] = [
    { title: 'CONDUCTOR DETAILS', rows: typed(info.conductor, () => conductorRows(profile, design)), ruled: true },
    { title: 'TOWER SPOTTING DATA', rows: typed(info.spotting, () => towerRows(design.towers)), ruled: true, head: true },
    { title: 'CLEARANCES', rows: typed(info.clearances, () => clearanceRows(profile, design, crossings)), ruled: false },
    { title: 'SAG TEMPLATE DATA', rows: typed(info.sag, () => sagRows(profile, design)), ruled: false },
  ].filter((s) => s.rows.length > 0);

  const legend = LEGEND_H + ((hot === 'none' ? 0 : 1) + Math.ceil(uses.length / 2) + Math.ceil(kinds.length / 2) + (close == null ? 0 : 1)) * EXTRA_H;
  const room = P.bottom - legend - P.top;
  let u = 2.1;
  const lay = () => sections.map((s) => layTable(s, u));
  const height = (t: Laid[]) => t.reduce((h, s) => h + s.h + u * 3.6, 0);
  let laid = lay();
  while (height(laid) > room && u > 0.2) { u *= 0.93; laid = lay(); }

  let y = P.top;
  return (
    <g data-layer={CAD.title}>
      <line x1={307.5} x2={307.5} y1={6} y2={267.5} {...INK} />
      {laid.map((s) => {
        const at = y + u * 2.2;
        y += s.h + u * 3.6;
        return <Table key={s.title} t={s} y={at} title={u * 1.1} />;
      })}
      <Legend y={P.bottom - legend} hot={hot} uses={uses} kinds={kinds} close={close} />
    </g>
  );
}

function Table({ t, y, title }: { t: Laid; y: number; title: number }) {
  const xs = t.cols.reduce((a, c) => [...a, a[a.length - 1] + c], [P.x]);
  const ys = t.heights.reduce((a, h) => [...a, a[a.length - 1] + h], [y]);
  return (
    <g fontSize={t.u}>
      <text x={P.x} y={y - title * 0.5} fontSize={title} fontWeight={700}>{t.title}</text>
      {t.ruled && <rect x={P.x} y={y} width={P.w} height={t.h} {...THIN} />}
      {t.cells.map((r, i) => (
        <g key={i} fontWeight={t.head && !i ? 700 : undefined}>
          {t.ruled && i > 0 && <line x1={P.x} x2={P.x + P.w} y1={ys[i]} y2={ys[i]} {...THIN} />}
          {r.map((c, j) => (
            <g key={j}>
              {t.ruled && j > 0 && <line x1={xs[j]} x2={xs[j]} y1={ys[i]} y2={ys[i + 1]} {...THIN} />}
              {c.map((l, k) => <text key={k} x={xs[j] + (t.ruled ? t.u * 0.5 : 0)} y={ys[i] + (k * 1.15 + (t.ruled ? 1.1 : 0.95)) * t.u}>{l}</text>)}
            </g>
          ))}
        </g>
      ))}
    </g>
  );
}

/** Two structures and the lines between them, named, in the colours of the drawing. */
function Legend({ y, hot, uses, kinds, close }: { y: number; hot: HotValues } & Used) {
  const a = P.x + 5;
  const b = P.x + 56;
  const top = y + 9;
  const foot = y + 47;
  const extra = y + LEGEND_H - 1;
  const usesY = extra + (hot === 'none' ? 0 : EXTRA_H);
  const kindsY = usesY + Math.ceil(uses.length / 2) * EXTRA_H;
  const wires: [string, number, string, number][] = [
    ['OPGW', 0, PAPER.gw, 0.2], ['TOP CONDUCTOR', 6, PAPER.cond!, 0.2], ['MIDDLE CONDUCTOR', 11, PAPER.cond!, 0.2],
    ['BOTTOM CONDUCTOR', 16, PAPER.cond!, 0.34], ['GROUND CLEARANCE LINE', 28, PAPER.clear, 0.2],
  ];
  return (
    <g fontSize={2.1}>
      <text x={P.x} y={y + 4} fontSize={2.3} fontWeight={700}>LEGENDS</text>
      {wires.map(([name, dy, color, w], i) => (
        <g key={name}>
          <path d={`M${a} ${top + dy} Q${(a + b) / 2} ${top + dy + (i ? 11 : 8)} ${b} ${top + dy}`} stroke={color} strokeWidth={w} fill="none" />
          <text x={b + 3} y={top + dy + 0.7}>{name}</text>
        </g>
      ))}
      {([['GROUND, SURVEYED', foot, undefined], ['GROUND, TERRAIN MODEL', foot + 2.8, modelDash(U)]] as const).map(([name, at, dash]) => (
        <g key={name}>
          <path d={`M${a - 4} ${at - 0.6} L${a} ${at} Q${(a + b) / 2} ${at + 4} ${b} ${at} L${b + 2} ${at - 0.3}`} stroke={PAPER.ground} strokeWidth={0.3} strokeDasharray={dash} fill="none" />
          <text x={b + 3} y={at + 0.5}>{name}</text>
        </g>
      ))}
      {[a, b].map((x) => <line key={x} x1={x} x2={x} y1={top} y2={foot} stroke={PAPER.tower} strokeWidth={0.5} />)}
      <circle cx={(a + b) / 2} cy={top + 21.5} r={0.75} fill={PAPER.bad} />
      <text x={b + 3} y={top + 22.2}>BELOW GROUND CLEARANCE</text>
      {hot !== 'none' && <text x={P.x} y={extra + 0.7}>{`CONDUCTORS AND CLEARANCE LINE: ${hot === 'all' ? 'HOT, AT MAXIMUM TEMPERATURE' : 'HOT WHERE SET, ELSE EVERYDAY SAG'}`}</text>}
      {uses.map((u, i) => {
        const x = P.x + (i % 2) * (P.w / 2);
        const at = usesY + Math.floor(i / 2) * EXTRA_H;
        return (
          <g key={u}>
            <UseSwatch use={u} x={x} y={at - 1.2} w={8} h={2.4} u={U} pal={PAPER} />
            <text x={x + 10} y={at + 0.7}>{`LAND USE: ${LAND_USE_LABEL[u].toUpperCase()}`}</text>
          </g>
        );
      })}
      {kinds.map((k, i) => {
        const x = P.x + (i % 2) * (P.w / 2);
        const at = kindsY + Math.floor(i / 2) * EXTRA_H;
        return (
          <g key={k}>
            <NoteSwatch kind={k} x={x} y={at - 1.4} w={8} h={2.6} u={U} pal={PAPER} />
            <text x={x + 10} y={at + 0.7}>{k === 'underground' ? 'UNDERGROUND, NOT TO SCALE' : k === 'other' ? 'OTHER NOTE' : NOTE_LABEL[k].toUpperCase()}</text>
          </g>
        );
      })}
      {close != null && <text x={P.x} y={kindsY + Math.ceil(kinds.length / 2) * EXTRA_H + 0.7} fill={PAPER.bad}>{`IN RED: LESS THAN ${close} m BELOW THE CONDUCTOR`}</text>}
    </g>
  );
}

// ------------------------------------------------------------------ title block

const T = { y: 267.5, h: 23.5 };
/** Left edges of the cells, and the right edge of the last one. */
const CELLS = [64, 90, 90, 60, 40, 64].reduce((a, w) => [...a, a[a.length - 1] + w], [6]);

/** Height of the capitals of the small titles and the revisions (mm). */
const CAP = 1.79;
/** From one line to the next, in heights of the capitals. */
const LEAD = 1.6;
const isoSize = (cap: number) => cap / ISO_CAPS;

/** One line in ISOCPEUR. Its width is set, so another font in its place still keeps to the box. */
function IsoLine({ t, x, y, cap, mid }: { t: string; x: number; y: number; cap: number; mid?: boolean }) {
  const u = isoSize(cap);
  return <text x={x} y={y} fontSize={u} textAnchor={mid ? 'middle' : undefined} textLength={isoWidth(t, u)} lengthAdjust="spacingAndGlyphs">{t}</text>;
}

/** A text inside a box: capitals `cap` mm high, wrapped, and made smaller until it fits. */
function Fit({ t, x, y, w, h, cap, mid }: { t: string; x: number; y: number; w: number; h: number; cap: number; mid?: boolean }) {
  if (!t.trim()) return null;
  const lay = () => wrap(t, w, isoSize(cap), false, isoWidth);
  const high = () => ((lines.length - 1) * LEAD + 1 + ISO_DROP / ISO_CAPS) * cap;
  // smaller rather than cutting a word in two
  const cut = () => cap > 1 && Math.max(...t.split(/\s+/).map((s) => isoWidth(s, isoSize(cap)))) > w;
  let lines = lay();
  while ((high() > h || cut()) && cap > 0.2) { cap *= 0.97; lines = lay(); }
  const top = y + (h - high()) / 2 + cap;
  return <>{lines.map((l, i) => l && <IsoLine key={i} t={l} x={mid ? x + w / 2 : x} y={top + i * LEAD * cap} cap={cap} mid={mid} />)}</>;
}

/** A name with its address right under it, as one block in the middle of the space. */
function NameBlock({ name, address, x, y, w, h, cap }: { name: string; address: string; x: number; y: number; w: number; h: number; cap: number }) {
  // a long name is written smaller before it takes a second line
  let top = cap;
  while (top > CAP && isoWidth(name, isoSize(top)) > w) top *= 0.97;
  const lay = (k: number) => ([[name, top * k], [address, CAP * k]] as const).flatMap(([t, c]) => (t.trim() ? wrap(t, w, isoSize(c), false, isoWidth).map((l) => ({ l, c })) : []));
  const words = `${name} ${address}`.split(/\s+/);
  let k = 1;
  let lines = lay(k);
  // the last line needs room below it only for the letters that hang down
  const high = () => lines.reduce((s, q) => s + q.c * LEAD, 0) - (lines.length ? lines[lines.length - 1].c * (LEAD - 1 - ISO_DROP / ISO_CAPS) : 0);
  while ((high() > h || (top * k > 1 && Math.max(...words.map((s) => isoWidth(s, isoSize(CAP * k)))) > w)) && k > 0.1) { k *= 0.97; lines = lay(k); }
  let at = y + (h - high()) / 2;
  return <>{lines.map(({ l, c }, i) => { const base = at + c; at += c * LEAD; return l && <IsoLine key={i} t={l} x={x} y={base} cap={c} />; })}</>;
}

function Caption({ x, y, t }: { x: number; y: number; t: string }) {
  return <IsoLine t={t} x={x + 1} y={y + 0.8 + CAP} cap={CAP} />;
}

/** The space for the client's logo, left of the client's name. */
export const LOGO_SPACE = { x: CELLS[5] + 0.85, y: T.y + 3.4, w: 23.8, h: 19 };

function TitleBlock({ info, no, of }: { info: SheetInfo; no: number; of: number }) {
  const [company, project, drawing, revs, sign, client] = CELLS;
  const { y, h } = T;
  const split = y + 14; // titles above, numbers below
  const rh = h / (MAX_REVISIONS + 1);
  const revCols = [revs, revs + 10, revs + 47.5];
  return (
    <g data-layer={CAD.title} fontFamily={`${ISO_FONT}, Arial, sans-serif`}>
      <line x1={6} x2={414} y1={y} y2={y} {...INK} strokeWidth={0.4} />
      {CELLS.slice(1, -1).map((x) => <line key={x} x1={x} x2={x} y1={y} y2={y + h} {...INK} />)}

      <image data-logo href={logo} x={company + 2} y={y + 4} width={15.5} height={15.5} />
      <NameBlock name={info.company} address={info.companyAddress} x={company + 19.5} y={y + 1.2} w={43} h={h - 2.4} cap={2.8} />

      <Caption x={project} y={y} t="PROJECT TITLE" />
      <Fit t={info.projectTitle} x={project + 2} y={y + 3.4} w={86} h={10} cap={2.8} mid />
      <Caption x={project} y={split} t="PROJECT ID" />
      <Fit t={info.projectId} x={project + 1.5} y={split + 3.2} w={27} h={5.8} cap={2.2} mid />
      <line x1={project + 30} x2={project + 30} y1={split} y2={y + h} {...THIN} />
      <Caption x={project + 30} y={split} t="LOCATION" />
      <Fit t={info.location} x={project + 31.5} y={split + 3.2} w={57} h={5.8} cap={2.2} mid />

      <Caption x={drawing} y={y} t="DRAWING TITLE" />
      <Fit t={info.drawingTitle.trim() || 'PLAN & PROFILE'} x={drawing + 2} y={y + 3.4} w={86} h={10} cap={2.8} mid />
      <Caption x={drawing} y={split} t="DRAWING NO." />
      <Fit t={info.drawingNo} x={drawing + 1.5} y={split + 3.2} w={70.7} h={5.8} cap={2.2} mid />
      <line x1={drawing + 73.7} x2={drawing + 73.7} y1={split} y2={y + h} {...THIN} />
      <Caption x={drawing + 73.7} y={split} t="SHEET" />
      <Fit t={`${no}/${of}`} x={drawing + 74.7} y={split + 3.2} w={14.3} h={5.8} cap={2.2} mid />
      <line x1={project} x2={revs} y1={split} y2={split} {...THIN} />

      {/* the oldest revision sits on the heading, newer ones stack on top */}
      {Array.from({ length: MAX_REVISIONS }, (_, i) => <line key={i} x1={revs} x2={sign} y1={y + (i + 1) * rh} y2={y + (i + 1) * rh} {...THIN} />)}
      {revCols.slice(1).map((x) => <line key={x} x1={x} x2={x} y1={y} y2={y + h} {...THIN} />)}
      {[{ rev: 'REV', text: 'DESCRIPTION', date: 'DATE' }, ...info.revisions].map((r, i) => {
        const top = y + h - (i + 1) * rh;
        return (
          <g key={i}>
            <Fit t={r.rev} x={revCols[0] + 0.7} y={top + 0.3} w={8.6} h={rh - 0.6} cap={CAP} mid />
            <Fit t={r.text} x={revCols[1] + 1} y={top + 0.3} w={35.5} h={rh - 0.6} cap={CAP} mid={!i} />
            <Fit t={r.date} x={revCols[2] + 0.7} y={top + 0.3} w={11.1} h={rh - 0.6} cap={CAP} mid />
          </g>
        );
      })}

      {/* one row each: the title on the left, the initials on the right */}
      <line x1={sign + 20} x2={sign + 20} y1={y} y2={y + h} {...INK} />
      {([['PREPARED:', info.prepared], ['CHECKED:', info.checked], ['APPROVED:', info.approved]] as const).map(([t, who], i) => {
        const top = y + (i * h) / 3;
        return (
          <g key={t}>
            {i > 0 && <line x1={sign} x2={client} y1={top} y2={top} {...INK} />}
            <Fit t={t} x={sign + 4.4} y={top + 0.5} w={15} h={h / 3 - 1} cap={CAP} />
            <Fit t={who} x={sign + 21.1} y={top + 0.5} w={18} h={h / 3 - 1} cap={CAP} />
          </g>
        );
      })}

      <Caption x={client} y={y} t="CLIENT" />
      {info.clientLogo && <image data-logo href={info.clientLogo} x={LOGO_SPACE.x} y={LOGO_SPACE.y} width={LOGO_SPACE.w} height={LOGO_SPACE.h} />}
      <NameBlock name={info.client} address={info.clientAddress} x={client + 25.8} y={y + 1.2} w={36.7} h={h - 2.4} cap={2.4} />
    </g>
  );
}
