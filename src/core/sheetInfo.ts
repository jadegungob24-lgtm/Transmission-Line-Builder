// What the printed plan and profile sheets say around the drawing: title block, side
// panel tables and drawing scale. Saved with the project.

export interface Revision { rev: string; text: string; date: string }

export interface SheetInfo {
  company: string;
  companyAddress: string;
  projectTitle: string;
  projectId: string;
  location: string;
  drawingTitle: string;
  drawingNo: string;
  client: string;
  clientAddress: string;
  /** Client logo as a small PNG data URL. */
  clientLogo: string;
  prepared: string;
  checked: string;
  approved: string;
  /** Oldest first. */
  revisions: Revision[];
  /** Side panel tables: one row per line, columns separated by | or a tab. */
  conductor: string;
  spotting: string;
  clearances: string;
  sag: string;
  /** Horizontal scale 1:n; 0 = fit about 940 m on each A3 sheet. */
  scaleH: number;
  /** Vertical scale 1:n; 0 = fit the height of the drawing. */
  scaleV: number;
}

export const EMPTY_SHEET = (): SheetInfo => ({
  company: 'HANSEI CORPORATION', companyAddress: '', projectTitle: '', projectId: '', location: '',
  drawingTitle: 'PLAN & PROFILE', drawingNo: '', client: '', clientAddress: '', clientLogo: '',
  prepared: '', checked: '', approved: '', revisions: [], conductor: '', spotting: '', clearances: '', sag: '', scaleH: 0, scaleV: 0,
});

export const MAX_REVISIONS = 4;
const MAX_LOGO = 400_000;

export function readSheetInfo(d: any): SheetInfo {
  const out = EMPTY_SHEET();
  if (!d || typeof d !== 'object') return out;
  for (const k of Object.keys(out) as (keyof SheetInfo)[]) {
    if (typeof out[k] === 'string' && typeof d[k] === 'string') (out as any)[k] = d[k].slice(0, k === 'clientLogo' ? MAX_LOGO : 4000);
  }
  if (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]*$/.test(out.clientLogo)) out.clientLogo = '';
  for (const k of ['scaleH', 'scaleV'] as const) if (typeof d[k] === 'number' && d[k] >= 0 && d[k] <= 100000) out[k] = d[k];
  if (Array.isArray(d.revisions)) {
    out.revisions = d.revisions.filter(Boolean).slice(0, MAX_REVISIONS)
      .map((r: any) => ({ rev: String(r.rev ?? '').slice(0, 6), text: String(r.text ?? '').slice(0, 60), date: String(r.date ?? '').slice(0, 20) }));
  }
  return out;
}

/** Rows of a side panel table. */
export const tableRows = (s: string) => s.split('\n').filter((l) => l.trim()).map((l) => l.split(/\t|\|/).map((c) => c.trim()));
