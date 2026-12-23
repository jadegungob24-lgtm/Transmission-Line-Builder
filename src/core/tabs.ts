import { holdProject, resumeProject, useStore } from './store';

// A project open in two tabs of the same browser: each saves the whole project, so the
// last one to save would overwrite the other. The tabs talk to each other, and only one
// at a time has a project; the others wait and save nothing.

type Msg = { project: string; tab: string } & (
  | { t: 'ask'; since: number }                // I just opened it: does anyone have it?
  | { t: 'mine'; to: string; since: number }   // I do
  | { t: 'take'; at: number }                  // I carry on with it here
  | { t: 'released'; to: string }              // saved, it is yours
);

/** How long to wait for the other tab to save (ms). A closed or sleeping tab never answers. */
const WAIT = 1000;
const tab = Math.random().toString(36).slice(2);
let since = 0;
let released: (() => void) | null = null;
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('phgrid.tabs');
const post = (m: Msg) => channel?.postMessage(m);

function ask() {
  since = Date.now();
  post({ t: 'ask', project: useStore.getState().projectId, tab, since });
}

/** Carry on with the project in this tab; the one that has it saves first, then waits. */
export async function takeOver() {
  const project = useStore.getState().projectId;
  await new Promise<void>((done) => {
    const timer = window.setTimeout(done, WAIT);
    released = () => { window.clearTimeout(timer); done(); };
    post({ t: 'take', project, tab, at: Date.now() });
  });
  released = null;
  since = Date.now();
  if (useStore.getState().projectId === project) resumeProject();
}

if (channel) {
  channel.onmessage = ({ data: m }: MessageEvent<Msg>) => {
    const { projectId, held } = useStore.getState();
    if (m.project !== projectId) return;
    if (m.t === 'ask') {
      // the tab that opened it first keeps it, so two tabs starting together do not both wait
      if (!held && (since < m.since || (since === m.since && tab < m.tab))) post({ t: 'mine', project: projectId, tab, to: m.tab, since: m.since });
    } else if (m.t === 'mine') {
      if (m.to === tab && m.since === since && !held) holdProject('open', false);
    } else if (m.t === 'take') {
      if (held) return;
      // a tab that was asleep reads this late, when the other one has already gone on
      holdProject('taken', Date.now() - m.at < WAIT * 0.7);
      post({ t: 'released', project: projectId, tab, to: m.tab });
    } else if (m.to === tab) released?.();
  };
  ask();
  useStore.subscribe((s, p) => { if (s.projectId !== p.projectId) ask(); });
  // back in a page the browser had put aside
  window.addEventListener('pageshow', (e) => { if (e.persisted && !useStore.getState().held) ask(); });
}
