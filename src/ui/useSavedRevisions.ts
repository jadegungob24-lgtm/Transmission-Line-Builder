import { useEffect, useState } from 'react';
import { useStore } from '../core/store';
import { listRevisions, RevisionHead, useRevisionChanges } from './revisionStore';

/** The revisions of this project that are saved in this browser, newest first; none while they are read or when they can not be. */
export function useSavedRevisions(): RevisionHead[] {
  const id = useStore((s) => s.projectId);
  const n = useRevisionChanges((s) => s.n);
  const [list, setList] = useState<RevisionHead[]>([]);
  useEffect(() => {
    let live = true;
    listRevisions(id).then((l) => { if (live) setList(l); }, () => { if (live) setList([]); });
    return () => { live = false; };
  }, [id, n]);
  return list;
}
export const dayOf = (date: string) => { const d = new Date(date); return isNaN(+d) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
