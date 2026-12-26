import { useEffect, useRef, useState } from 'react';
import { addable, addProjects, deleteAccount, downloadAll, settle, signIn, signOut, useCloud } from '../core/cloud';
import { useStore } from '../core/store';
import { Modal } from './Modal';
import { Privacy } from './Privacy';
import { Icon } from './Icons';

// The account button in the title bar and its windows: sign in, add projects, account, and
// which version to keep when a project changed on two devices.

const close = () => useCloud.setState({ dialog: null });
const Head = ({ children }: { children: React.ReactNode }) => (
  <div className="info-head"><b>{children}</b><button className="x" onClick={close} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
);

export function AccountButton() {
  const ready = useCloud((s) => s.ready);
  const user = useCloud((s) => s.user);
  if (!ready) return null;
  if (!user) return <button className="tb-account" onClick={() => useCloud.setState({ dialog: 'sign-in' })}><Icon name="account" /> Sign in</button>;
  return <button className="tb-account tb-user" onClick={() => useCloud.setState({ dialog: 'account' })} title={`Account: ${user.email}`} aria-label={`Account: ${user.email}`}>{user.name.trim().charAt(0).toUpperCase() || '?'}</button>;
}

/** What the title bar says about the open project when someone is signed in; null = as usual. */
export function useOnlineStatus(): { text: string; title: string; warn: boolean } | null {
  const user = useCloud((s) => s.user);
  const status = useCloud((s) => s.status);
  const conflicts = useCloud((s) => s.conflicts);
  const linked = useCloud((s) => s.linked);
  const id = useStore((s) => s.projectId);
  if (!user) return null;
  if (!linked[id]) return { text: 'On this device only', title: 'This project is not in your account. Add it from the Projects menu.', warn: false };
  if (conflicts.includes(id)) return { text: 'Choose a version', title: 'This project also changed on another device', warn: true };
  if (status === 'offline') return { text: 'Offline, saved here', title: 'Saved on this device. It goes online when there is a connection.', warn: true };
  if (status === 'full') return { text: 'Not saved online', title: 'There is no more room in your account or in this browser. The project is still saved on this device.', warn: true };
  if (status === 'error') return { text: 'Not saved online', title: 'The online part did not answer properly. It is tried again in a minute; the project is saved on this device.', warn: true };
  return status === 'saving' ? { text: 'Saving online…', title: 'Saved on this device, being sent to your account', warn: false } : { text: 'Saved online', title: 'Saved on this device and in your account', warn: false };
}

export function AccountDialogs() {
  const dialog = useCloud((s) => s.dialog);
  const conflicts = useCloud((s) => s.conflicts);
  const id = useStore((s) => s.projectId);
  const held = useStore((s) => s.held);
  if (held) return null;
  if (dialog === 'sign-in') return <SignIn />;
  if (dialog === 'add') return <AddProjects />;
  if (dialog === 'account') return <AccountWindow />;
  if (dialog === 'privacy') return <Privacy />;
  return conflicts.includes(id) ? <TwoVersions key={id} id={id} /> : null;
}

let script: Promise<void> | null = null;
/** Google's own button code, loaded only when someone wants to sign in. */
const loadGoogle = () => (script ??= new Promise<void>((done, fail) => {
  const el = document.createElement('script');
  el.src = 'https://accounts.google.com/gsi/client';
  el.onload = () => done();
  el.onerror = () => { script = null; el.remove(); fail(new Error('blocked')); };
  document.head.appendChild(el);
}));

function SignIn() {
  const box = useRef<HTMLDivElement>(null);
  const clientId = useCloud((s) => s.clientId);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    let here = true;
    loadGoogle().then(() => {
      const g = (window as any).google?.accounts?.id;
      if (!here || !box.current || !g) return;
      g.initialize({ client_id: clientId, callback: async (r: { credential: string }) => {
        setMsg('Signing in…');
        try { await signIn(r.credential); } catch (e) { setMsg((e as { status?: number }).status === 403 ? 'This trial has no room for more accounts.' : 'Signing in did not work. Please try again.'); }
      } });
      g.renderButton(box.current, { theme: 'outline', size: 'large', text: 'signin_with', width: 260 });
    }).catch(() => here && setMsg('Google could not be reached. Check the connection, or a blocker in this browser.'));
    return () => { here = false; };
  }, [clientId]);
  return (
    <Modal label="Sign in" onClose={close}>
      <Head>Continue your work on any device</Head>
      <p>Sign in to keep your projects in your own account. Sign in on another device with the same Google account to carry on there.</p>
      <div ref={box} className="acc-google" />
      {msg && <p role="status">{msg}</p>}
      <p className="muted small">Your name, your email address and the projects you add are stored online. Other users cannot open your projects. You can delete everything at any time. Without an account, the app works as before. <PrivacyLink /></p>
      <p className="small bad">This is a trial: use test projects only.</p>
    </Modal>
  );
}

const PrivacyLink = () => <button className="link" onClick={() => useCloud.setState({ dialog: 'privacy' })}>Privacy notice</button>;

function AddProjects() {
  const [list] = useState(addable);
  const [on, setOn] = useState(() => new Set(list.map((p) => p.id)));
  const flip = (id: string) => setOn((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  return (
    <Modal label="Add projects to your account" onClose={close}>
      <Head>Add projects to your account?</Head>
      <p>These projects are only in this browser. Choose the ones to open on your other devices too.</p>
      <div className="acc-list">
        {list.map((p) => <label key={p.id}><input type="checkbox" checked={on.has(p.id)} onChange={() => flip(p.id)} /> {p.name}</label>)}
      </div>
      <div className="info-actions">
        <button className="primary" disabled={!on.size} onClick={() => { addProjects([...on]); close(); }}>Add {on.size === 1 ? '1 project' : `${on.size} projects`}</button>
        <button onClick={close}>Not now</button>
      </div>
    </Modal>
  );
}

const mb = (n: number) => `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;

function AccountWindow() {
  const { user, online, max } = useCloud();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [note, setNote] = useState('');
  if (!user) return null;
  const run = async (f: () => Promise<string | null>) => {
    setBusy(true);
    const e = await f();
    if (e) { setMsg(e); setBusy(false); }
  };
  const download = async () => {
    setBusy(true);
    setMsg('');
    setNote('Preparing your file…');
    const r = await downloadAll();
    setBusy(false);
    setNote('');
    if (typeof r === 'string') { setMsg(r); return; }
    const a = document.createElement('a');
    const url = URL.createObjectURL(r.file);
    a.href = url;
    a.download = `Transmission Line Builder ${new Date().toLocaleDateString('en-CA')}.zip`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    setNote(`Downloaded ${r.projects} project${r.projects === 1 ? '' : 's'}. To open one, unzip the file and use Project > Restore.`);
    if (r.missing) setMsg('Some changes on this device are not online yet, so they are not in the file.');
  };
  const used = online.reduce((n, p) => n + p.size, 0);
  return (
    <Modal label="Account" onClose={close}>
      <Head>{user.name}</Head>
      <p className="muted">{user.email}</p>
      <p>{online.length} project{online.length === 1 ? '' : 's'} online, {mb(used)} of {mb(max)} used.</p>
      {note && <p role="status">{note}</p>}
      {msg && <p className="bad" role="alert">{msg}</p>}
      <div className="info-actions">
        <button disabled={busy} onClick={download} title="One zip with a backup file of every project in your account">Download everything</button>
      </div>
      <div className="info-actions">
        <button className="primary" disabled={busy} onClick={() => run(() => signOut(false))}>Sign out</button>
        <button disabled={busy} onClick={() => { if (confirm('Sign out and take the projects of your account off this device? They stay in your account. Named revisions are kept only in this browser and are deleted with them: to keep them, first save a backup that includes revisions.')) void run(() => signOut(true)); }}>Sign out and clear this device</button>
      </div>
      <p className="muted small">On a computer that others use, clear it. Otherwise your projects stay readable in this browser.</p>
      <div className="info-actions">
        <button className="danger" disabled={busy} onClick={() => { if (confirm(`Delete your account and its ${online.length} online project${online.length === 1 ? '' : 's'}? This cannot be undone. The copies in this browser stay.`)) void run(deleteAccount); }}>Delete account…</button>
      </div>
      <p className="small"><PrivacyLink /></p>
    </Modal>
  );
}

function TwoVersions({ id }: { id: string }) {
  const name = useStore((s) => s.projects.find((p) => p.id === id));
  const there = useCloud((s) => s.online.find((p) => p.id === id));
  const [busy, setBusy] = useState(false);
  const pick = async (use: 'here' | 'online') => { setBusy(true); await settle(id, use); setBusy(false); };
  const when = (t?: number) => (t ? new Date(t).toLocaleString() : '');
  return (
    <Modal label="Two versions of this project" onClose={() => {}}>
      <div className="info-head"><b>{name?.name} changed on two devices</b></div>
      <p>Choose the version to continue with. The other one is kept as a separate project, so nothing is lost.</p>
      <div className="info-actions acc-two">
        <button disabled={busy} onClick={() => pick('here')}><b>This device</b><span className="muted small">Changed {when(name?.updated)}</span></button>
        <button disabled={busy} onClick={() => pick('online')}><b>The other device</b><span className="muted small">Saved online {when(there?.updated)}</span></button>
      </div>
    </Modal>
  );
}
