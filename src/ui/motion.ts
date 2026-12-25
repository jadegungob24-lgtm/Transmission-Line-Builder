// Movement in the interface is short and only answers something the user did. The times are
// the --t1 to --t3 values in workspace.css; CSS switches them off for reduced motion.
// This file has the times and the way to run a movement from code; ui/viewLayers.ts uses it for the
// views that fill the workspace, ui/dock/glide.ts for the panels around the drawing.

const still = window.matchMedia('(prefers-reduced-motion: reduce)');

/** How long to wait for a movement of this length (ms): not at all when Windows asks for reduced motion. */
export const moveTime = (ms: number) => (still.matches ? 0 : ms);

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
/** One of the times in workspace.css (ms). */
export const timeOf = (name: '--t1' | '--t2' | '--t3') => {
  const t = token(name); // "200ms", or ".2s" once the build has shortened it
  return moveTime((parseFloat(t) || 0) * (/\ds$/.test(t) ? 1000 : 1));
};

/** Move an element from one state to another with the app's own easing. It ends as its styles have it. */
export function move(el: Element, from: Keyframe, to: Keyframe, ms: number, hold = false): Animation {
  return el.animate([from, to], { duration: ms, easing: token('--ease') || 'ease-out', fill: hold ? 'both' : 'none' });
}
