import { useStore } from '../core/store';
import type { Tool } from '../core/types';

// The stringing tools (left tool panel → Stringing): string conductors between
// structures, unstring a span, and auto-route a line of structures with its
// conductors strung. One list, used by the panel and the keyboard shortcuts.

export interface StringingTool {
  id: string;
  tool: Tool;
  defId: string | null;
  name: string;
  icon: string;
  desc: string;
  key?: string;
}

export const STRINGING_TOOLS: StringingTool[] = [
  { id: 'connect', tool: 'connect', defId: null, name: 'String Conductors', icon: 'connect', key: 'C', desc: 'Click structures one after another to string phase conductors and ground wires between them.' },
  { id: 'unstring', tool: 'unstring', defId: null, name: 'Unstring', icon: 'unstring', key: 'K', desc: 'Click a span to remove its conductors; the structures stay.' },
  { id: 'route-dc', tool: 'route', defId: 'dc-suspension', name: 'Auto Route · DC Lattice', icon: 'route', desc: 'Click start and end: suspension towers are placed at the ruling span along the terrain, with dead-ends at the ends, and strung.' },
  { id: 'route-sc', tool: 'route', defId: 'sc-suspension', name: 'Auto Route · SC Lattice', icon: 'route', desc: 'Single-circuit lattice route between two points.' },
  { id: 'route-pole', tool: 'route', defId: 'pole-dc', name: 'Auto Route · Steel Poles', icon: 'route', desc: 'Double-circuit steel pole line (34.5–138 kV).' },
  { id: 'route-dist', tool: 'route', defId: 'pole-dist', name: 'Auto Route · Distribution', icon: 'route', desc: '13.8–34.5 kV distribution feeder on concrete poles.' },
];

export const STRINGING_TOOL_IDS: Tool[] = ['connect', 'unstring', 'route'];

export function isStringingActive(tool: Tool, buildDefId: string | null, t: StringingTool) {
  return tool === t.tool && (t.defId == null || buildDefId === t.defId);
}

/** Start a stringing tool, switching to a voltage the structure type supports. */
export function startStringingTool(t: StringingTool) {
  const s = useStore.getState();
  s.setTool(t.tool, t.defId);
  const v = s.voltage;
  if (t.id === 'route-dist' && !['v13', 'v34'].includes(v)) s.setVoltage('v13');
  if (t.id === 'route-pole' && !['v34', 'v69', 'v115', 'v138'].includes(v)) s.setVoltage('v69');
  if ((t.id === 'route-dc' || t.id === 'route-sc') && ['v13', 'v34'].includes(v)) s.setVoltage('v230');
}
