import { setLayout } from './layout';

/** Open the Design criteria, at one of its groups when it is named ("towers", "wires", "clearance"). */
export function openCriteria(at?: string) {
  setLayout({ dialog: 'criteria' });
  if (at) window.setTimeout(() => document.querySelector(`.criteria [data-group^="${at}"]`)?.scrollIntoView({ block: 'start' }), 60);
}
