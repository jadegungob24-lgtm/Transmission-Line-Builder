import { useState } from 'react';
import logo from '../assets/logo.png';
import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { useTerrain } from '../core/elevations';
import { redo, undo, useHud, useStore } from '../core/store';
import { hasElev } from '../core/terrain';
import { runtime } from '../map/runtime';
import { Explorer } from './explorer/Explorer';
import { Icon } from './Icons';
import { isDark, openPanel, setLayout, useLayout } from './layout';
import { Row, RowOverlapWarning, RowTriggerInput, Toggle } from './Panels';
import { AccountButton, useOnlineStatus } from './Account';
import { ProjectMenu } from './Projects';
import { RibbonTabs } from './Ribbon';
import { Search } from './Search';
import { Side } from './Side';

// The fixed parts of the workspace: title bar, left panel and status bar.

export function TitleBar() {
  const hist = useStore((s) => s.history);
  const saveFailed = useStore((s) => s.saveFailed);
  const held = useStore((s) => s.held);
  const online = useOnlineStatus();
  const theme = useLayout((s) => s.theme);
  const { left, right } = useLayout();
  const dark = isDark(theme);
  const steps = (n: number) => (n ? ` · ${n} step${n > 1 ? 's' : ''}` : ' · nothing left');
  return (
    <header className="titlebar">
      <button className="tb-btn only-narrow" aria-pressed={left} onClick={() => setLayout({ left: !left, ...(left ? {} : { right: false }) })} title="Project Explorer" aria-label="Project Explorer"><Icon name="explorer" /></button>
      <img className="tb-logo" src={logo} alt="Hansei" title="Transmission Line Builder" width={30} height={30} />
      <ProjectMenu />
      <span className={`tb-saved${saveFailed || held || online?.warn ? ' failed' : ''}`} role="status" title={saveFailed ? 'This browser refused to store the project (storage full or blocked). Save a backup file from the Project tab.' : online?.title ?? 'Saved in this browser as you work'}>
        {(saveFailed || held || online?.warn) && <Icon name="notSaved" />}
        {held ? 'Paused' : saveFailed ? 'Not saved' : online?.text ?? 'Saved'}
      </span>
      <button className="tb-btn" disabled={!hist.undo} onClick={() => { if (undo()) runtime.ctrl?.refresh(); }} title={`Undo (Ctrl+Z)${steps(hist.undo)}`} aria-label="Undo"><Icon name="undo" /></button>
      <button className="tb-btn" disabled={!hist.redo} onClick={() => { if (redo()) runtime.ctrl?.refresh(); }} title={`Redo (Ctrl+Y)${steps(hist.redo)}`} aria-label="Redo"><Icon name="redo" /></button>
      <RibbonTabs />
      <span className="tb-gap" />
      <Search />
      <AccountButton />
      <button className="tb-btn" onClick={() => setLayout({ theme: dark ? 'light' : 'dark' })} title={dark ? 'Switch to light mode' : 'Switch to dark mode'} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}><Icon name={dark ? 'sun' : 'moon'} /></button>
      <button className="tb-btn tb-help" onClick={() => useStore.getState().set({ showWelcome: true })} title="Help" aria-label="Help"><Icon name="help" /></button>
      <button className="tb-btn" onClick={() => setLayout({ settings: true })} title="Settings" aria-label="Settings"><Icon name="settings" /></button>
      <button className="tb-btn only-narrow" aria-pressed={right} onClick={() => setLayout({ right: !right, ...(right ? {} : { left: false }) })} title="Properties" aria-label="Properties"><Icon name="properties" /></button>
    </header>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="lsec">
      <button className="lsec-head" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="chevron" turn={open ? 'down' : undefined} /> {title}</button>
      {open && <div className="lsec-body">{children}</div>}
    </section>
  );
}

export function LeftPanel() {
  const project = useStore((s) => s.projectId);
  return <Side side="left" title="Project Explorer"><Explorer key={project} /><div className="side-foot"><LeftSections /></div></Side>;
}

function LeftSections() {
  const net = useStore((s) => s.network);
  const env = useStore((s) => s.env);
  const setEnv = useStore((s) => s.setEnv);
  const nStruct = useStore((s) => Object.keys(s.structures).length);
  const rows = (Object.keys(VOLTAGES) as VoltageId[]).filter((v) => net.circuitKm[v]);
  const ckm = rows.reduce((a, v) => a + net.circuitKm[v], 0);
  return (
    <>
      <Section title="Lines">
        {rows.length === 0 && <p className="muted small">No lines yet. In the Build tab, pick a tower and click on land to start one.</p>}
        {rows.map((v) => (
          <Row key={v} k={<span><i className="cl-dot" style={{ background: VOLTAGES[v].color }} />{VOLTAGES[v].label}</span>} v={`${net.circuitKm[v].toFixed(2)} ckm`} />
        ))}
        {rows.length > 1 && <Row k="All circuits" v={`${ckm.toFixed(2)} ckm`} />}
        {nStruct > 0 && <><Row k="Route length" v={`${net.routeKm.toFixed(2)} km`} /><Row k="Structures" v={String(nStruct)} /></>}
        <RowOverlapWarning />
      </Section>
      <Section title="Layers">
        <Toggle label="ROW corridor" v={env.row} on={(v) => setEnv({ row: v })} />
        <Toggle label="Centreline" v={env.centerline} on={(v) => setEnv({ centerline: v })} />
        <Toggle label="Tower names" v={env.towerNames} on={(v) => setEnv({ towerNames: v })} />
        <Toggle label="Clouds" v={env.clouds} on={(v) => setEnv({ clouds: v })} />
        <Toggle label="Rain" v={env.rain} on={(v) => setEnv({ rain: v })} />
        <RowTriggerInput />
      </Section>
    </>
  );
}

const formatAlt = (m: number) => (m >= 10000 ? `${(m / 1000).toFixed(0)} km` : m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`);

export function StatusBar() {
  const h = useHud();
  const seen = h.lat !== 0 || h.lng !== 0;
  const tool = useStore((s) => s.tool);
  const ex = useStore((s) => s.env.exaggeration);
  const voltage = useStore((s) => s.voltage);
  const missing = useStore((s) => Object.values(s.structures).filter((x) => !hasElev(x)).length);
  const busy = useTerrain((s) => s.busy);
  return (
    <footer className="statusbar">
      <span>{seen ? `${h.lat.toFixed(5)}°N ${h.lng.toFixed(5)}°E` : 'Move over the map for coordinates'}</span>
      {seen && <span>Ground {h.elev.toFixed(0)} m</span>}
      <span className="sb-more">Eye {formatAlt(h.alt)}</span>
      <span className="sb-more">Heading {Math.round(((h.bearing % 360) + 360) % 360) % 360}°</span>
      <span className="sb-more">Tilt {Math.round(h.pitch)}°</span>
      {ex !== 1 && <span className="sb-more">Terrain drawn ×{ex}</span>}
      <span className="tb-gap" />
      {busy ? <span><Icon name="loading" className="spin" /> Reading ground elevations…</span> : missing > 0 && <button className="sb-warn" onClick={() => openPanel('checks')}><Icon name="missing" /> {missing} without ground elevation</button>}
      {tool !== 'select' && <span className="sb-more">Right-click or Esc to cancel</span>}
      <span><i className="cl-dot" style={{ background: VOLTAGES[voltage].color }} />{VOLTAGES[voltage].label}</span>
    </footer>
  );
}
