import { memo } from 'react';
import logo from '../../assets/logo.png';
import type { CrsId } from '../../core/crs';
import { ISO_CAPS, ISO_DROP, ISO_FONT, isoWidth } from '../../core/isocpeur';
import { LAND_USE_LABEL, LAND_USES, LineDesign, LandUse } from '../../core/lineDesign';
import { MAX_REVISIONS, SheetInfo } from '../../core/sheetInfo';
import { drawingNo } from '../../core/sheetSets';
import type { Span, Structure } from '../../core/types';
import { NOTE_LABEL, NotedProfile, NoteKind, tooClose } from '../../network/lineNotes';
import { chainage, Profile } from '../../network/profile';
import { groundText, HotValues } from '../profile/at';
import { blocksHeight, CAD, Frame, Grid, layoutBlocks, modelDash, PAPER, PlacedCrossing, ProfileLayers, StructureBlocks, textW } from '../profile/draw';
import { MapStrip } from '../profile/MapStrip';
import { kindsOf, NoteSwatch } from '../profile/notes';
import { bandRows, UseSwatch, ZoneBand, zoneRuns } from '../profile/zones';
import { KEY_H, KeyPlan } from './KeyPlan';
import { Match, Page, SheetPlan, U, ZONE_LANES } from './plan';
import { SideTable, sideTables } from './tables';

// One sheet, drawn in millimetres: structure data, profile and map strip on the left,
// the engineer's tables and the legend on the right, the title block below. Texts, lines
// and the title block have one size on every paper; plan.ts says where they stand.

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
  /** Written on the paper of a sheet that changed since it was issued, when that is asked for. */
  mark?: (i: number) => string | null;
  /** The map picture is in place, or could not be loaded. */
  onReady?: (i: number, ok: boolean) => void;
}

const DRAWN: Record<HotValues, string> = {
  all: 'Conductors are drawn hot, at maximum temperature.',
  some: 'Conductors are drawn hot, at maximum temperature. Spans without a hot value are drawn at the everyday sag, and their clearance at maximum temperature is not checked.',
  none: 'Conductors are drawn at the everyday sag. No separate value for maximum temperature is set, so the clearance at maximum temperature is not checked.',
};

export const SheetSvg = memo(function SheetSvg({ i, plan, info, crs, design, hot, profile, structures, spans, crossings, mark, onReady }: SheetProps) {
  const part = plan.sheets[i];
  const { page } = plan;
  const { draw } = page;
  const f: Frame = { x0: part.x0, x1: part.x1, z0: part.z0, z1: part.z1, left: draw.left, right: part.right, top: draw.top, bottom: draw.bottom, u: U, pal: PAPER };
  const showBlocks = page.shows('blocks');
  const blocks = showBlocks ? blocksOf(f, page, profile, structures, crs) : null;
  const zones = zoneRuns(profile, ZONE_LANES);
  return (
    <svg className="sheet-svg" viewBox={`0 0 ${page.w} ${page.h}`} role="img" aria-label={`Sheet ${part.no} of ${plan.of}`} style={{ fontFamily: 'Arial, Helvetica, sans-serif' }}>
      <rect data-cad="skip" width={page.w} height={page.h} fill="#fff" />
      {blocks
        ? <StructureBlocks f={f} y={f.top - blocksHeight(blocks.lanes, U)} layout={blocks} />
        : showBlocks && <text x={f.left} y={f.top - 1.5} fontSize={U}>The structures are too close together to write their data at this scale.</text>}
      <Grid f={f} km={false} keepIn={plan.keepIn} />
      <ProfileLayers f={f} p={profile} o={{ wires: true, clearance: true, crossings, lengths: true, foot: bandRows(zones) * U, notes: profile.notes, objectGap: design.objectGap, keepIn: plan.keepIn }} />
      <ZoneBand f={f} runs={zones} />
      {page.shows('map') && (
        <MapStrip
          f={f} box={{ x: draw.left, y: draw.mapTop, w: f.right - draw.left, h: draw.mapBottom - draw.mapTop }}
          p={profile} structures={structures} spans={spans} crossings={crossings} notes={profile.notes} px={onReady ? 7 : 4} onReady={onReady && ((ok) => onReady(i, ok))} keepIn={plan.keepIn}
        />
      )}
      {part.before && <MatchLine f={f} m={part.before} side="before" foot={bandRows(zones) * U} under={draw.mapBottom} />}
      {part.after && <MatchLine f={f} m={part.after} side="after" foot={bandRows(zones) * U} under={draw.mapBottom} />}
      <text data-layer={CAD.scales} x={(draw.left + draw.right) / 2} y={draw.mapBottom + 4.4} fontSize={2.6} fontWeight={700} textAnchor="middle">
        {`SCALE H 1:${plan.scaleH.toLocaleString('en-US')}\u2003V 1:${plan.scaleV.toLocaleString('en-US')} (${page.id})`}
      </text>
      <text data-layer={CAD.scales} x={(draw.left + draw.right) / 2} y={draw.mapBottom + 7.8} fontSize={U} textAnchor="middle">{groundText(profile, f.x0, f.x1)}</text>
      <text data-layer={CAD.scales} x={(draw.left + draw.right) / 2} y={draw.mapBottom + 10.6} fontSize={U} textAnchor="middle">{DRAWN[hot]}</text>
      {mark?.(i) && <text data-layer={CAD.scales} data-mark="" x={(draw.left + draw.right) / 2} y={draw.mapBottom + 16} fontSize={2.6} fontWeight={700} fill={PAPER.bad} textAnchor="middle">{mark(i)}</text>}
      {page.panel && <SidePanel
        page={page} P={page.panel} keyPlan={plan.set?.keyPlan && ((x, y, w) => <KeyPlan x={x} y={y} w={w} p={profile} structures={structures} part={part} />)}
        info={info} profile={profile} crossings={crossings} design={design} hot={hot} uses={LAND_USES.filter((u) => zones.some((z) => z.use === u))} kinds={kindsOf(profile.notes)}
        close={profile.notes?.placed.some((q) => tooClose(q, design.objectGap)) ? design.objectGap : undefined}
      />}
      <TitleBlock page={page} info={info} number={drawingNo(plan.set?.number, part.no, info.drawingNo)} no={part.no} of={plan.of} />
      <rect data-layer={CAD.border} x={6} y={6} width={page.w - 12} height={page.h - 12} {...INK} strokeWidth={0.4} />
    </svg>
  );
});

/** The structure data. On a narrower last sheet it may use the empty paper beside the drawing. */
function blocksOf(f: Frame, page: Page, profile: Profile, structures: Record<string, Structure>, crs: CrsId) {
  if (f.right >= page.draw.right) return layoutBlocks(f, profile, structures, crs, 2);
  const whole = { ...f, right: page.draw.right, x1: f.x0 + ((f.x1 - f.x0) * (page.draw.right - f.left)) / (f.right - f.left) };
  return layoutBlocks(whole, { ...profile, stations: profile.stations.filter((s) => s.x <= f.x1 + 1e-6) }, structures, crs, 2);
}

/** Where the next sheet takes over. Its text stands in the part both sheets show, or under the drawing when that is too narrow. */
function MatchLine({ f, m, side, foot, under }: { f: Frame; m: Match; side: 'before' | 'after'; foot: number; under: number }) {
  const x = f.left + ((m.x - f.x0) / (f.x1 - f.x0)) * (f.right - f.left);
  const text = `Match line, sheet ${m.no}, station ${chainage(m.x)}`;
  const last = side === 'after';
  const beside = (last ? f.right - x : x - f.left) >= 3;
  return (
    <g data-layer={CAD.scales} data-match={side} fontSize={U}>
      <line x1={x} x2={x} y1={f.top} y2={f.bottom} stroke="#000" strokeWidth={0.5} strokeDasharray="6 1.5 1.5 1.5" />
      {beside
        ? <text transform={`translate(${last ? x + 2.2 : x - 0.8} ${f.bottom - foot - 1}) rotate(-90)`} fontWeight={700} stroke="#fff" strokeWidth={0.5} paintOrder="stroke" strokeLinejoin="round">{text}</text>
        : <text x={last ? f.right : f.left} y={under + 4.4} textAnchor={last ? 'end' : undefined} fontWeight={700}>{text}</text>}
    </g>
  );
}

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

type Panel = NonNullable<Page['panel']>;
const LEGEND_H = 54;
/** A line of the legend that is only there when used, such as the land uses. */
const EXTRA_H = 3.6;

type Section = Omit<SideTable, 'id'>;
interface Laid extends Section { u: number; cols: number[]; cells: string[][][]; heights: number[]; h: number }

const sum = (a: number[]) => a.reduce((p, q) => p + q, 0);

/** Column widths, wrapped cells and row heights of a table, at text height `u` or smaller. */
function layTable(s: Section, u: number, P: Panel): Laid {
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

function SidePanel({ page, P, keyPlan, info, profile, crossings, design, hot, uses, kinds, close }: { page: Page; P: Panel; keyPlan?: ((x: number, y: number, w: number) => React.ReactNode) | false; info: SheetInfo; profile: Profile; crossings: PlacedCrossing[]; design: LineDesign; hot: HotValues } & Used) {
  const sections = sideTables(info, profile, design, crossings);

  const legend = !page.shows('legend') ? 0 : LEGEND_H + ((hot === 'none' ? 0 : 1) + Math.ceil(uses.length / 2) + Math.ceil(kinds.length / 2) + (close == null ? 0 : 1)) * EXTRA_H;
  const key = keyPlan ? KEY_H : 0;
  const room = P.bottom - legend - key - P.top;
  let u = 2.1;
  const lay = () => sections.map((s) => layTable(s, u, P));
  const height = (t: Laid[]) => t.reduce((h, s) => h + s.h + u * 3.6, 0);
  let laid = lay();
  while (height(laid) > room && u > 0.2) { u *= 0.93; laid = lay(); }

  let y = P.top;
  return (
    <g data-layer={CAD.title}>
      <line x1={P.x - 2} x2={P.x - 2} y1={6} y2={page.title.y} {...INK} />
      {laid.map((s) => {
        const at = y + u * 2.2;
        y += s.h + u * 3.6;
        return <Table key={s.title} P={P} t={s} y={at} title={u * 1.1} />;
      })}
      {keyPlan && keyPlan(P.x, P.bottom - legend - key, P.w)}
      {legend > 0 && <Legend P={P} y={P.bottom - legend} hot={hot} uses={uses} kinds={kinds} close={close} />}
    </g>
  );
}

function Table({ P, t, y, title }: { P: Panel; t: Laid; y: number; title: number }) {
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
function Legend({ P, y, hot, uses, kinds, close }: { P: Panel; y: number; hot: HotValues } & Used) {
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

const TITLE_H = 23.5;
/** Left edges of the cells, and the right edge of the last one. */
const cellsOf = (page: Page) => [64, 90, 90, 60, 40, 64].reduce((a, w) => [...a, a[a.length - 1] + w], [page.title.x]);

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
export const logoSpace = (page: Page) => ({ x: cellsOf(page)[5] + 0.85, y: page.title.y + 3.4, w: 23.8, h: 19 });

function TitleBlock({ page, info, number, no, of }: { page: Page; info: SheetInfo; number: string; no: number; of: number }) {
  const cells = cellsOf(page);
  const [company, project, drawing, revs, sign, client] = cells;
  const y = page.title.y;
  const h = TITLE_H;
  const logoAt = logoSpace(page);
  const split = y + 14; // titles above, numbers below
  const rh = h / (MAX_REVISIONS + 1);
  const revCols = [revs, revs + 10, revs + 47.5];
  return (
    <g data-layer={CAD.title} fontFamily={`${ISO_FONT}, Arial, sans-serif`}>
      <line x1={company} x2={page.w - 6} y1={y} y2={y} {...INK} strokeWidth={0.4} />
      {/* on larger paper the block stands in the corner */}
      {company > 6 && <line x1={company} x2={company} y1={y} y2={y + h} {...INK} strokeWidth={0.4} />}
      {cells.slice(1, -1).map((x) => <line key={x} x1={x} x2={x} y1={y} y2={y + h} {...INK} />)}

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
      <Fit t={number} x={drawing + 1.5} y={split + 3.2} w={70.7} h={5.8} cap={2.2} mid />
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
      {info.clientLogo && <image data-logo href={info.clientLogo} x={logoAt.x} y={logoAt.y} width={logoAt.w} height={logoAt.h} />}
      <NameBlock name={info.client} address={info.clientAddress} x={client + 25.8} y={y + 1.2} w={36.7} h={h - 2.4} cap={2.4} />
    </g>
  );
}
