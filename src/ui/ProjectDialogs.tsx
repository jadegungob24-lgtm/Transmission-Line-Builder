import { Backup } from './Backup';
import { Criteria } from './Criteria';
import { useLayout } from './layout';
import { ProjectRecord } from './ProjectRecord';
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
    default: return null;
  }
}
