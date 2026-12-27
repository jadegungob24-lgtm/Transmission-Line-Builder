import writeXlsxFile from 'write-excel-file/browser';
import { create } from 'zustand';
import { compareBackup, contentsOf, Report, Totals, totalsOf } from '../core/backup';
import { gridLine } from '../core/crs';
import { readRevisions, Revision } from '../core/revisions';
import { fillElevations, missingElevations } from '../core/elevations';
import { setOf } from '../core/sheetSets';
import { useHud, useStore } from '../core/store';
import { buildStructureListSheets, LIST_PRINT, SheetNos } from '../core/structureList';
import { readRulers, useDraw } from '../map/drawTools';
import { lineTakeoff } from '../network/lineTakeoff';
import { traceLines } from '../network/lines';
import { computeProfile } from '../network/profile';
import { withBusy } from './busy';
import { addRevisions } from './revisionStore';
import { setLayout } from './layout';
import { exportDwg, exportKmz, exportScheduleXlsx } from './Schedule';
import { planSheets } from './sheets/plan';

// Actions reached from more than one place (ribbon, settings, welcome window, dock).

/** Show a message in the hint line for a moment. */
export function say(msg: string, ok = true) {
  useHud.setState({ msg, ok });
  window.setTimeout(() => { if (useHud.getState().msg === msg) useHud.setState({ msg: '', ok: true }); }, 4000);
}

const count = () => Object.keys(useStore.getState().structures).length;

export function clearMap() {
  if (confirm('Remove every structure and line?')) useStore.getState().clearAll();
}

const spanLength = (a: Parameters<typeof gridLine>[0], b: Parameters<typeof gridLine>[1]) => gridLine(a, b).length;
/** What a backup made now holds, in numbers. */
export const backupTotals = (): Totals => totalsOf({ ...useStore.getState(), rulers: useDraw.getState().rulers }, spanLength);

/** The whole project as one file: the network, its drawings and its ruler lines, and a count of them. */
export function backupText(revisions?: Revision[]) {
  const d = { ...JSON.parse(useStore.getState().exportSave()), rulers: useDraw.getState().rulers };
  // the revisions come last and apart: versions of the app that do not know them read the rest as always
  return JSON.stringify({ contents: { ...contentsOf(d, new Date(), spanLength), ...(revisions ? { revisions: revisions.length } : {}) }, ...d, ...(revisions ? { revisions } : {}) });
}

/** What came back from the last restored file, for the Backup window; null = the window is about saving one. */
export const useRestored = create<{ report: Report | null }>()(() => ({ report: null }));
export function openBackup() {
  useRestored.setState({ report: null });
  setLayout({ dialog: 'backup' });
}

const some = (n: number, one: string) => (n ? [`${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`] : []);

/** Put a backup file in place of the open project. The promise is there when revisions are still being stored. */
export function loadBackup(text: string, name: string): Promise<void> | void {
  let file: any;
  try { file = JSON.parse(text); } catch { file = null; }
  if (!file || typeof file !== 'object' || !file.structures || !file.spans) return say(`${name} is not a valid backup file`, false);
  const s = useStore.getState();
  const { rulers } = useDraw.getState();
  // older backups have no drawings or ruler lines in them: the project keeps its own
  const drawings = Array.isArray(file.overlays);
  const lines = Array.isArray(file.rulers);
  const here = [...some(count(), 'structure'), ...some(Object.keys(s.roads).length, 'access road'), ...(drawings ? some(s.overlays.length, 'drawing') : []), ...(lines ? some(rulers.length, 'ruler line') : [])];
  if (here.length && !confirm(`Replace what is in this project (${here.join(', ')}) with "${name}"?${lines && rulers.length ? '\n\nUndo brings back the rest, but not the ruler lines.' : ''}`)) return;
  if (!s.importSave(text)) return say(`${name} is not a valid backup file`, false);
  if (lines) useDraw.setState({ rulers: readRulers(file.rulers), rulerSel: [] });
  // counted from what the app has now, not from the file
  const report = compareBackup(file, { ...useStore.getState(), rulers: useDraw.getState().rulers }, name, spanLength);
  const told = file.contents?.revisions;
  const had = Number.isInteger(told) && told > 0 ? told as number : Array.isArray(file.revisions) ? file.revisions.length : 0;
  if (had) report.revisions = { had, now: null, damaged: [], renamed: [] };
  useRestored.setState({ report });
  setLayout({ settings: false, dialog: 'backup' });
  if (had) return restoreRevisions(file.revisions, report, useStore.getState().projectId);
}

/** Add the revisions of a file to those the project has. Nothing that is here already is replaced. */
async function restoreRevisions(list: unknown, report: Report, projectId: string) {
  const { good, damaged } = readRevisions(list);
  const { had } = report.revisions!;
  let done: Report['revisions'];
  try {
    const { kept, renamed } = await addRevisions(projectId, good);
    done = { had, now: kept, damaged, renamed, ...(Array.isArray(list) ? {} : { error: 'The list of revisions in the file can not be read.' }) };
  } catch (e) {
    done = { had, now: 0, damaged, renamed: [], error: (e as Error).message };
  }
  // the window may show another report by now
  if (useRestored.getState().report === report) useRestored.setState({ report: { ...report, revisions: done } });
}

/** Download a text as a .json file. */
export function downloadJson(text: string, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'network'}.json`;
  a.click();
  const url = a.href;
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const downloadBackup = (text: string) => { const s = useStore.getState(); downloadJson(text, s.projects.find((p) => p.id === s.projectId)?.name ?? 'network'); };
export const backupJson = () => downloadBackup(backupText());
export const backupWithRevisions = (revisions: Revision[]) => downloadBackup(backupText(revisions));

export function restoreJson() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    loadBackup(await f.text(), f.name);
  };
  input.click();
}

/** The plan and profile sheets each structure of a line is drawn on, with the scales set there. */
export const sheetNumbers: SheetNos = (route) => {
  const { structures, spans, sheet } = useStore.getState();
  // where the sheets are cut depends on the length only, so the ground is not needed
  const p = computeProfile(route, structures, spans, () => null, new Map());
  if (!p) return [];
  // of two spans between the same structures, the line of the one that the profile and its sheets show
  const lines = traceLines(structures, spans);
  const line = lines.find((l) => l.spans.includes(p.spans[0].id)) ?? { spans: p.spans.map((s) => s.id), route };
  const set = setOf(line, sheet.sets, (id) => !!spans[id], lines);
  const { sheets } = planSheets(p, [], sheet, set);
  return p.stations.map(({ x }) => sheets.flatMap((s) => (x >= s.x0 - 1e-6 && x <= s.x1 + 1e-6 ? [s.no] : [])));
};

/** Download the Structure List (.xlsx), one worksheet per line. */
async function exportStructureList() {
  const s = useStore.getState();
  const project = s.projects.find((p) => p.id === s.projectId)?.name ?? 'Project';
  const sheets = buildStructureListSheets(project, s.structures, s.spans, sheetNumbers, s.notes,
    (lines, k) => lineTakeoff(lines, k, s.structures, s.spans, s.design)?.rows.map((r) => r.byAngle) ?? null);
  await writeXlsxFile(
    sheets as Parameters<typeof writeXlsxFile>[0],
    { fontFamily: 'Calibri', fontSize: 10, features: [LIST_PRINT] } as Parameters<typeof writeXlsxFile>[1],
  ).toFile(`${project.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Project'} - Structure List.xlsx`);
  const strung = new Set(Object.values(s.spans).flatMap((q) => [q.a, q.b]));
  const alone = Object.keys(s.structures).filter((id) => !strung.has(id)).length;
  if (alone) say(`Exported. ${alone} structure${alone === 1 ? ' is' : 's are'} not on a line, so not in the list.`);
}

/** Export, making sure every ground elevation has been read first. */
export async function runExport(kind: 'xlsx' | 'kmz' | 'dwg' | 'list'): Promise<void> {
  if (!count()) return say('Nothing to export yet', false);
  if (kind === 'list' && !Object.keys(useStore.getState().spans).length) return say('Connect the structures into a line first', false);
  if (missingElevations()) await withBusy('Reading the ground elevations', fillElevations);
  const n = missingElevations();
  if (n && kind !== 'kmz' && !confirm(`The ground elevation of ${n} structure${n === 1 ? '' : 's'} could not be read, so ${n === 1 ? 'it' : 'they'} will be ${kind === 'list' ? 'left blank' : 'exported as 0 m'}.\n\nExport anyway?`)) return;
  const make = async () => {
    if (kind === 'xlsx') await exportScheduleXlsx();
    else if (kind === 'list') await exportStructureList();
    else if (kind === 'kmz') exportKmz();
    else await exportDwg();
  };
  try {
    await withBusy(`Making the ${{ xlsx: 'Excel', list: 'structure list', kmz: 'Google Earth', dwg: 'AutoCAD' }[kind]} file`, make, count() > 200);
  } catch {
    say('Export failed. Please try again.', false);
  }
}
