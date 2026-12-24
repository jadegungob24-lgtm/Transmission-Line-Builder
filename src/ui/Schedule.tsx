import writeXlsxFile from 'write-excel-file/browser';
import { buildNgcpWorkbookSheets } from '../core/excel';
import { buildKmz } from '../core/kmz';
import { useStore } from '../core/store';
import { lineTakeoff, spansOf, typedFor } from '../network/lineTakeoff';

// The project as files for Excel, Google Earth and AutoCAD. The schedule on the screen is in schedule/.

const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Project';

/** Download the current project's tower schedule in NGCP format with live Excel formulas (.xlsx). */
export async function exportScheduleXlsx() {
  const s = useStore.getState();
  const project = s.projects.find((p) => p.id === s.projectId)?.name ?? 'Project';
  const sheets = buildNgcpWorkbookSheets(project, s.structures, s.spans, s.roads, (routes, k) => {
    const { takeoff: rules, towers } = s.design;
    const own = typedFor(spansOf(routes[k], s.spans), s.explorer.lines);
    const take = lineTakeoff(routes, k, s.structures, s.spans, s.design, own);
    return take && rules ? { take, rules, towers, typedLength: own?.length != null } : null;
  });
  await writeXlsxFile(sheets as Parameters<typeof writeXlsxFile>[0], {
    fontFamily: 'Calibri',
    fontSize: 10,
  }).toFile(`${safeName(project)} - Tower Schedule.xlsx`);
}

/** Download the current project's structures as Google Earth pins (.kmz). */
export function exportKmz() {
  const s = useStore.getState();
  const project = s.projects.find((p) => p.id === s.projectId)?.name ?? 'Project';
  const blob = buildKmz(project, s.structures, s.spans, s.roads);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName(project)}.kmz`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Download the current project's structures and spans as an AutoCAD .dwg (PRS92 / PTM coordinates). */
export async function exportDwg() {
  const s = useStore.getState();
  const project = s.projects.find((p) => p.id === s.projectId)?.name ?? 'Project';
  const { buildDwg } = await import('../core/dwg');
  const blob = buildDwg(project, s.structures, s.spans, s.roads);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName(project)}.dwg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
