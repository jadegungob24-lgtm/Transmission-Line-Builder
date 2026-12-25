import type { Selection, Span, Structure } from '../../core/types';
import { spansAt } from '../../network/connectivity';
import { traceLines } from '../../network/lines';
import { lineRoute } from '../../network/profile';

// Which line the plan and profile opens by itself, when it is on screen with none open.

/** What is selected, as the memory of Clear keeps it; '' = nothing. */
export const selectionKey = (s: Selection | null) => (s ? `${s.kind}:${s.id}` : '');

/** After Clear the panel stays empty until something else is selected. `cleared` = what was selected at the time, null = not cleared. */
export const stillCleared = (cleared: string | null, selected: Selection | null): string | null =>
  (cleared != null && (!selected || selectionKey(selected) === cleared) ? cleared : null);

/** The line of what is selected; failing that the only line of the project; null = leave it as it is. */
export function lineToOpen(o: {
  shown: boolean; open: boolean; cleared: string | null; selected: Selection | null;
  structures: Record<string, Structure>; spans: Record<string, Span>;
}): Selection | null {
  if (!o.shown || o.open || stillCleared(o.cleared, o.selected) != null) return null;
  if (o.selected && lineRoute(o.selected, o.structures, o.spans, spansAt(o.spans))) return o.selected;
  const lines = traceLines(o.structures, o.spans);
  return lines.length === 1 ? { kind: 'span', id: lines[0].first } : null;
}
