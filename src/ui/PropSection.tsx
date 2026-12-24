import { useState } from 'react';
import { Icon } from './Icons';

// A part of the Properties panel that folds away. Which parts are closed is remembered in this
// browser, for every structure and span alike.

const KEY = 'phgrid.props.v1';
function closed(): string[] {
  try {
    const d: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(d) ? d.filter((q) => typeof q === 'string') : [];
  } catch {
    return [];
  }
}

/** `hold` keeps it open for now, whatever was chosen: its values are changing. */
export function PropSection({ id, title, hold, children }: { id: string; title: string; hold?: boolean; children: React.ReactNode }) {
  const [shut, setShut] = useState(() => closed().includes(id));
  const open = hold || !shut;
  const flip = () => {
    if (hold) return;
    setShut(!shut);
    try { localStorage.setItem(KEY, JSON.stringify([...closed().filter((q) => q !== id), ...(shut ? [] : [id])])); } catch { /* storage blocked: just not remembered */ }
  };
  return (
    <>
      <button className="psec" aria-expanded={open} onClick={flip}>
        <Icon name="chevron" turn={open ? 'down' : undefined} />{title}
        {/* shown by CSS when the closed part holds a warning */}
        <em className="psec-flag">Needs attention</em>
      </button>
      {/* only hidden, so something half typed in it is kept */}
      <div className="psec-body" hidden={!open}>{children}</div>
    </>
  );
}
