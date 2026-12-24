import { create } from 'zustand';

// Long tasks (import, export, a big deletion) say what they are doing. Short ones say nothing,
// so the message does not flash by.

const WAIT_MS = 500;

interface Busy { label: string | null }
export const useBusy = create<Busy>()(() => ({ label: null }));

let jobs = 0;
const paint = () => new Promise<void>((done) => { requestAnimationFrame(() => window.setTimeout(done, 0)); window.setTimeout(done, 100); });

/**
 * Run a task with a message once it has taken half a second. `big` = show it at once: the
 * work will hold up the page, so a message asked for later would come too late.
 */
export async function withBusy<T>(label: string, task: () => T | Promise<T>, big = false): Promise<T> {
  const mine = ++jobs;
  const show = () => { if (mine === jobs) useBusy.setState({ label }); };
  const timer = window.setTimeout(show, WAIT_MS);
  try {
    if (big) { show(); await paint(); }
    return await task();
  } finally {
    window.clearTimeout(timer);
    if (mine === jobs) useBusy.setState({ label: null });
  }
}
