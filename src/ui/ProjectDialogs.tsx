import { Areas } from './Areas';
import { Backup } from './Backup';
import { Corridor } from './Corridor';
import { Criteria } from './Criteria';
import { DrawingImport } from './DrawingImport';
import { useLayout } from './layout';
import { ProjectRecord } from './ProjectRecord';
import { Reports } from './Reports';
import { Revisions } from './Revisions';
import { Steps } from './Steps';
import { Templates } from './Templates';
import { WireLibrary } from './WireLibrary';

/** The windows about the whole project; one is open at a time. */
export function ProjectDialogs() {
  const dialog = useLayout((s) => s.dialog);
  switch (dialog) {
    case 'criteria': return <Criteria />;
    case 'record': return <ProjectRecord />;
    case 'wires': return <WireLibrary />;
    case 'templates': return <Templates />;
    case 'backup': return <Backup />;
    case 'reports': return <Reports />;
    case 'steps': return <Steps />;
    case 'corridor': return <Corridor />;
    case 'areas': return <Areas />;
    case 'drawingImport': return <DrawingImport />;
    case 'revisions': return <Revisions />;
    default: return null;
  }
}
