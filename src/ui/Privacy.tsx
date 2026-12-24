import { useCloud } from '../core/cloud';
import { Modal } from './Modal';
import { Icon } from './Icons';

// What the online part keeps about a person. Every line here has to match what the code does:
// worker/index.ts (what is stored and deleted), worker/google.ts, core/cloud.ts, and the
// addresses in map/MapView.tsx, core/terrain.ts and ui/Search.tsx.

export function Privacy() {
  const back = () => useCloud.setState({ dialog: useCloud.getState().user ? 'account' : 'sign-in' });
  return (
    <Modal label="Privacy notice" className="privacy" onClose={back}>
      <div className="info-head"><b>Privacy notice</b><button className="x" onClick={back} title="Back (Esc)" aria-label="Back"><Icon name="close" /></button></div>
      <p className="small bad">Draft for the trial, 24 December 2026. Use test projects only.</p>

      <h4>Without an account</h4>
      <p>Your projects stay in this browser. Nothing about you is stored in our database.</p>

      <h4>What is stored when you sign in</h4>
      <ul>
        <li>Your name, your email address and your Google account number. Google gives us these. We never see your Google password.</li>
        <li>The projects you add to your account, with their names, sizes and the time of the last save.</li>
        <li>When you first signed in, and how many saves you made in the last minute you saved, to limit misuse.</li>
        <li>One cookie that keeps you signed in for up to 30 days. It is not used for advertising or tracking.</li>
      </ul>

      <h4>What it is used for</h4>
      <p>Only to let you open your projects on your devices. It is not sold or used for advertising.</p>

      <h4>Where it is, and who can see it</h4>
      <ul>
        <li>It is stored by Cloudflare, the company that hosts this app, in a database in the Asia-Pacific region. This can be outside the Philippines.</li>
        <li>Other users cannot open your projects. The people who run this app can reach the database, so do not add anything they may not see.</li>
        <li>A copy of your projects is also kept in each browser where you open them. On a shared computer, use “Sign out and clear this device”.</li>
      </ul>

      <h4>Other services the app uses</h4>
      <p>Google handles the sign-in. Maps, ground elevations and place searches come from Esri, OpenStreetMap, OpenTopoMap and Amazon, with or without an account. They receive your internet address, the area you look at and the places you search for, but not your account or your project files.</p>

      <h4>What you can do</h4>
      <ul>
        <li><b>See or take a copy:</b> “Download everything” in the account window.</li>
        <li><b>Correct:</b> change a project in the app. Your name and email address are updated from Google each time you sign in.</li>
        <li><b>Delete:</b> delete one project, or “Delete account” for everything online. It is removed at once, but the database can still be restored to an earlier moment for up to 7 days. Copies in your browsers stay until you delete them there.</li>
      </ul>

      <h4>Questions</h4>
      <p>During the trial, ask the person who gave you the link to this app.</p>
      <div className="info-actions"><button className="primary" onClick={back}>Back</button></div>
    </Modal>
  );
}
