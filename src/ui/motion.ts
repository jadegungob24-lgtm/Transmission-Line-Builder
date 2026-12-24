// Movement in the interface is short and only answers something the user did. The times are
// the --t1 to --t3 values in workspace.css; CSS switches them off for reduced motion.

const still = window.matchMedia('(prefers-reduced-motion: reduce)');

/** How long to wait for a movement of this length (ms): not at all when Windows asks for reduced motion. */
export const moveTime = (ms: number) => (still.matches ? 0 : ms);
