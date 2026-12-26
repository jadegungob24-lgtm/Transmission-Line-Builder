import { useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { DesignStep, designSteps, STEP_NAME, STEP_STATE, StepFact, StepId, StepState } from '../core/designSteps';
import { useStore } from '../core/store';
import type { Span, Structure } from '../core/types';
import { countOpen } from '../network/accepted';
import { computeProfile } from '../network/profile';
import { Coverage, coverageOf, groundRuns } from '../network/surveyed';
import type { VoltageId } from '../catalog/voltages';
import { useCheckList } from './Checks';
import { criteriaInUse } from './criteriaDraft';
import type { IconName } from './iconData';
import { Icon } from './Icons';
import { openPanel, ProjectDialog, setLayout, showMap } from './layout';
import { showInProfile } from './locate';
import { revisionFacts, useRevisionChanges } from './revisionStore';
import { Modal } from './Modal';
import { setProfileView } from './profile/view';
import { sheetSetFacts } from './sheets/setFacts';
import { openSurveyImport } from './SurveyImport';
import './lineSettings.css';
import './projectDialogs.css';
import './steps.css';

// The steps of the design with what is open in each (core/designSteps.ts), and the way to each place.

const ICON: Record<StepState, IconName> = { done: 'done', started: 'edit', open: 'missing', unknown: 'loading' };
const BATCH = 40;

/** How much of the ground under all spans is surveyed, worked out a few spans at a time. */
function useCoverage(structures: Record<string, Structure>, spans: Record<string, Span>, ground: unknown, design: unknown): Coverage | null {
  const [found, setFound] = useState<{ of: unknown[]; cover: Coverage } | null>(null);
  const of = [structures, spans, ground, design];
  useEffect(() => {
    let live = true;
    void (async () => {
      let [surveyed, length, i] = [0, 0, 0];
      for (const sp of Object.values(spans)) {
        if (!structures[sp.a] || !structures[sp.b]) continue;
        if (i++ % BATCH === 0) { await new Promise((r) => window.setTimeout(r)); if (!live) return; }
        // the terrain has no part in this, so it is not waited for
        const s = computeProfile([sp.a, sp.b], structures, { [sp.id]: sp }, () => null, new Map())?.spans[0];
        if (!s) continue;
        const c = coverageOf(groundRuns([s]));
        surveyed += c.surveyed;
        length += c.length;
      }
      setFound({ of: [structures, spans, ground, design], cover: { surveyed, length, pct: length ? Math.min(100, (surveyed / length) * 100) : 0 } });
    })();
    return () => { live = false; };
  }, [structures, spans, ground, design]);
  return found?.of.every((q, i) => q === of[i]) ? found.cover : null;
}

/** What is known of the revisions kept in this browser; nothing until they are read. */
function useRevisionFact(): StepFact | undefined {
  const id = useStore((s) => s.projectId);
  const n = useRevisionChanges((s) => s.n);
  const [fact, setFact] = useState<StepFact>();
  useEffect(() => {
    let live = true;
    void revisionFacts(id).then((f) => {
      if (!live) return;
      if (!f) setFact({ state: 'unknown', text: 'This browser does not let the app keep revisions' });
      else if (!f.last) setFact({ state: 'open', text: 'No revision is saved in this browser' });
      else setFact({ state: 'started', text: `${f.count} revision${f.count === 1 ? '' : 's'} saved in this browser, the last is ${f.last.name}` });
    });
    return () => { live = false; };
  }, [id, n]);
  return fact;
}

const count = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`;
/** The sheets that were issued, and whether the project changed since. Looked up after the window shows. */
function useSheetFact(): StepFact | undefined {
  const at = useStore(useShallow((s) => [s.sheet, s.structures, s.spans, s.crossings, s.zones, s.notes, s.ground, s.design, s.crs, s.explorer]));
  const [fact, setFact] = useState<StepFact>({ state: 'unknown', text: 'Being looked up' });
  useEffect(() => {
    const t = window.setTimeout(() => {
      const s = useStore.getState();
      const f = sheetSetFacts(s.sheet, s);
      const lines = count(f.lines, 'line');
      if (!f.lines) setFact({ state: 'open', text: 'There is no line yet' });
      else if (f.outOfDate) setFact({ state: 'open', text: `${count(f.outOfDate, 'issued sheet set')} changed since the issue` });
      else if (f.issued === f.lines) setFact({ state: 'done', text: `The sheets of ${lines} are issued, and nothing changed since` });
      else setFact(f.issued || f.sets ? { state: 'started', text: `Issued for ${f.issued} of ${lines}` } : { state: 'open', text: 'No sheets are marked as issued' });
    }, 60);
    return () => window.clearTimeout(t);
  }, at); // eslint-disable-line react-hooks/exhaustive-deps
  return fact;
}

const to = (dialog: ProjectDialog) => () => setLayout({ dialog });
/** Opens the profile, of the line on show or else of the first one. */
function toProfile(mode: 'profile' | 'sheets') {
  const { spans, structures, profileOf } = useStore.getState();
  setLayout({ dialog: null });
  setProfileView({ mode });
  const there = profileOf && (profileOf.kind === 'span' ? spans : structures)[profileOf.id];
  const first = Object.values(spans).find((s) => structures[s.a] && structures[s.b]);
  if (there || !first) openPanel('profile');
  else showInProfile({ kind: 'span', id: first.id });
}
const GO: Record<StepId, { text: string; go: () => void }[]> = {
  record: [{ text: 'Project information', go: to('record') }],
  criteria: [{ text: 'Design criteria', go: to('criteria') }],
  survey: [{ text: 'Import a survey', go: () => { setLayout({ dialog: null }); openSurveyImport(); } }],
  route: [{ text: 'Build tools', go: () => { setLayout({ dialog: null, tab: 'build', tools: true }); showMap(); } }],
  wires: [{ text: 'Wire library', go: to('wires') }],
  // the table is in the Line settings of the profile
  towers: [{ text: 'Profile, Line settings', go: () => toProfile('profile') }],
  checks: [{ text: 'Checks', go: () => { setLayout({ dialog: null }); openPanel('checks'); } }],
  sheets: [{ text: 'Sheets', go: () => toProfile('sheets') }],
  issue: [{ text: 'Revisions', go: to('revisions') }, { text: 'Reports', go: to('reports') }],
};

export function Steps() {
  const structures = useStore((s) => s.structures);
  const spans = useStore((s) => s.spans);
  const design = useStore((s) => s.design);
  const sheet = useStore((s) => s.sheet);
  const ground = useStore((s) => s.ground);
  const { checks, pending } = useCheckList();
  const coverage = useCoverage(structures, spans, ground, design);
  const issue = useRevisionFact();
  const sheets = useSheetFact();
  const steps = useMemo(() => {
    const volts = [...new Set(Object.values(spans).map((s) => s.voltage))] as VoltageId[];
    return designSteps({ sheet, design, structures, spans, coverage, criteria: criteriaInUse(design, volts), checks: pending ? null : countOpen(checks, design.accepted), issue, sheets });
  }, [issue, sheets, sheet, design, structures, spans, coverage, checks, pending]);
  const close = () => setLayout({ dialog: null });
  return (
    <Modal label="Design steps" className="line-settings pd-win" onClose={close}>
      <div className="info-head"><b>Design steps</b><button className="x" onClick={close} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <div className="ls-body">
        <p className="small">What is open in each step. They can be done in any order.</p>
        <ol className="stp-list">{steps.map((s) => <Row key={s.id} s={s} />)}</ol>
        <p className="muted small">Done means that nothing is open in that step. It does not say that the design is right: an engineer has to review it.</p>
      </div>
      <div className="info-actions imp-actions"><button className="primary" onClick={close}>Close</button></div>
    </Modal>
  );
}

function Row({ s }: { s: DesignStep }) {
  return (
    <li className="stp">
      <span className={`stp-state ${s.state}`}><Icon name={ICON[s.state]} />{STEP_STATE[s.state]}</span>
      <div className="stp-what"><b>{STEP_NAME[s.id]}</b><div className="muted small">{s.text}</div></div>
      <div className="stp-go">{GO[s.id].map((g) => <button key={g.text} className="btn" aria-label={`Open: ${g.text}`} onClick={g.go}>{g.text}</button>)}</div>
    </li>
  );
}
