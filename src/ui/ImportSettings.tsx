import { useId, useState } from 'react';
import { AnySettings, deleteSettings, findSettings, loadSettings, MAX_SETTINGS_NAME, renameSettings, Saved, saveSettings } from '../core/importSettings';
import './surveyImport.css';

// The saved settings of an import window: choose, save under a name, rename and delete. Used by
// the survey import and the drawing import; each sees only its own.

export function ImportSettings<K extends AnySettings['for']>({ what, now, use }: {
  what: K;
  /** The settings in the window as they are. */
  now: () => Extract<AnySettings, { for: K }>;
  /** Take over settings; gives back the columns that are not in this file. */
  use: (s: Extract<AnySettings, { for: K }>) => string[];
}) {
  const uid = useId();
  const [store, setStore] = useState(loadSettings);
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [said, setSaid] = useState<{ text: string; tone: '' | 'svi-warn' | 'bad' } | null>(null);
  const mine = store.list.filter((s): s is Saved<Extract<AnySettings, { for: K }>> => s.what.for === what);
  const on = mine.find((s) => s.id === id);

  const after = (error: string, text: string) => {
    if (!error) setStore(loadSettings());
    setSaid(error ? { text: error, tone: 'bad' } : { text, tone: '' });
    return !error;
  };
  const choose = (next: string) => {
    setId(next);
    const s = mine.find((q) => q.id === next);
    if (!s) { setSaid(null); return; }
    setName(s.name);
    const missing = use(s.what);
    setSaid(missing.length ? { text: `"${s.name}" is used, but this file has no column for: ${missing.join(', ')}. Choose ${missing.length === 1 ? 'it' : 'them'} below. The rest is filled in.`, tone: 'svi-warn' } : { text: `"${s.name}" is used.`, tone: '' });
  };
  const save = () => {
    const had = findSettings(loadSettings().list, what, name);
    if (had && !confirm(`Replace the saved settings "${had.name}"?`)) return;
    if (after(saveSettings(name, now()), `Saved as "${name.trim()}" in this browser.`)) setId(findSettings(loadSettings().list, what, name)?.id ?? '');
  };
  const rename = () => { if (on) after(renameSettings(on.id, name), `Renamed to "${name.trim()}".`); };
  const remove = () => {
    if (!on || !confirm(`Delete the saved settings "${on.name}"?`)) return;
    if (after(deleteSettings(on.id), `"${on.name}" is deleted.`)) { setId(''); setName(''); }
  };

  return (
    <details className="svi-codes svi-saved" open={mine.length > 0 || !!said || undefined}>
      <summary>Saved settings{mine.length ? ` (${mine.length})` : ''}</summary>
      <div className="svi-set">
        {mine.length > 0 && (
          <>
            <label htmlFor={`${uid}-s`} className="muted">Use</label>
            <select id={`${uid}-s`} value={on ? id : ''} onChange={(e) => choose(e.target.value)}>
              <option value="">Choose saved settings</option>
              {mine.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </>
        )}
        <label htmlFor={`${uid}-n`} className="muted">Name</label>
        <input id={`${uid}-n`} value={name} maxLength={MAX_SETTINGS_NAME} autoComplete="off" onChange={(e) => setName(e.target.value)} />
        <div className="svi-links">
          <button type="button" className="link" onClick={save} disabled={!name.trim()}>Save these settings</button>
          {on && <button type="button" className="link" onClick={rename} disabled={!name.trim() || name.trim() === on.name}>Rename</button>}
          {on && <button type="button" className="link svi-remove" onClick={remove}>Delete</button>}
        </div>
      </div>
      {store.problem && <p className="small svi-warn">{store.problem}</p>}
      <p className={`small ${said?.tone ?? ''}`} role="status">{said?.text ?? ''}</p>
    </details>
  );
}
