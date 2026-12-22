import { useState } from 'react';
import logo from '../assets/logo.png';
import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { useTerrain } from '../core/elevations';
import { redo, undo, useHud, useStore } from '../core/store';
import { hasElev } from '../core/terrain';
import { SUN } from '../map/environment';
import { runtime } from '../map/runtime';
import { ToolIcon } from './Icons';
import { isDark, setLayout, useLayout } from './layout';
import { OverlayList, Row, RowOverlapWarning, RowTriggerInput, Toggle } from './Panels';
import { ProjectMenu } from './Projects';
import { Search } from './Search';
import { Side } from './Side';

// The fixed parts of the workspace: title bar, left panel and status bar.

export function TitleBar() {
  const hist = useStore((s) => s.history);
  const saveFailed = useStore((s) => s.saveFailed);
  const theme = useLayout((s) => s.theme);
  const { left, right } = useLayout();
  const dark = isDark(theme);
  const steps = (n: number) => (n ? ` · ${n} step${n > 1 ? 's' : ''}` : ' · nothing left');
  return (
    <header className="titlebar">
      <button className="tb-btn only-narrow" aria-pressed={left} onClick={() => setLayout({ left: !left, ...(left ? {} : { right: false }) })} title="Lines and layers" aria-label="Lines and layers"><ToolIcon name="layers" /></button>
      <img className="tb-logo" src={logo} alt="Hansei" width={30} height={30} />
      <b className="tb-name">Transmission Line Builder</b>
      <ProjectMenu />
      <span className={`tb-saved${saveFailed ? ' failed' : ''}`} role="status" title={saveFailed ? 'This browser refused to store the project (storage full or blocked). Save a backup file from the Project tab.' : 'Saved in this browser as you work'}>
        {saveFailed ? 'Not saved' : 'Saved'}
      </span>
      <button className="tb-btn" disabled={!hist.undo} onClick={() => { if (undo()) runtime.ctrl?.refresh(); }} title={`Undo (Ctrl+Z)${steps(hist.undo)}`} aria-label="Undo"><ToolIcon name="undo" /></button>
      <button className="tb-btn" disabled={!hist.redo} onClick={() => { if (redo()) runtime.ctrl?.refresh(); }} title={`Redo (Ctrl+Y)${steps(hist.redo)}`} aria-label="Redo"><ToolIcon name="redo" /></button>
      <span className="tb-gap" />
      <Search />
      <button className="tb-btn" onClick={() => setLayout({ theme: dark ? 'light' : 'dark' })} title={dark ? 'Switch to light mode' : 'Switch to dark mode'} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}><ToolIcon name={dark ? 'sun' : 'moon'} /></button>
      <button className="tb-btn tb-help" onClick={() => useStore.getState().set({ showWelcome: true })} title="Help" aria-label="Help"><ToolIcon name="help" /></button>
      <button className="tb-btn" onClick={() => setLayout({ settings: true })} title="Settings" aria-label="Settings"><ToolIcon name="settings" /></button>
      <button className="tb-btn only-narrow" aria-pressed={right} onClick={() => setLayout({ right: !right, ...(right ? {} : { left: false }) })} title="Properties" aria-label="Properties"><ToolIcon name="props" /></button>
    </header>
  );
}

/** Generation and load under the fixed daytime sun (solar gives less under rain clouds). */
function usePower() {
  const net = useStore((s) => s.network);
  const rain = useStore((s) => s.env.rain);
  const solarNow = net.solarMW * Math.sin((SUN.elevation * Math.PI) / 180) * (rain ? 0.35 : 1);
  const gen = net.capacityMW - net.solarMW + solarNow;
  const served = net.loadMW > 0 ? Math.min(1, Math.min(gen, net.servedMW) / net.loadMW) : 0;
  return { net, gen, served };
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="lsec">
      <button className="lsec-head" aria-expanded={open} onClick={() => setOpen(!open)}><span aria-hidden>{open ? '▾' : '▸'}</span> {title}</button>
      {open && <div className="lsec-body">{children}</div>}
    </section>
  );
}

export function LeftPanel() {
  return <Side side="left" title="Lines and layers"><LeftSections /></Side>;
}

function LeftSections() {
  const { net, gen, served } = usePower();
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
      <Section title="Imported drawings"><OverlayList /></Section>
      <Section title="System">
        <Row k="Generation" v={`${gen.toFixed(0)} MW`} />
        <Row k="Installed capacity" v={`${net.capacityMW} MW`} />
        <Row k="Connected load" v={`${net.loadMW} MW`} />
        <Row k="Load served" v={<span className={!net.loadMW ? 'muted' : served >= 0.999 ? 'ok' : 'bad'}>{net.loadMW ? `${(served * 100).toFixed(0)}%` : '—'}</span>} />
        <Row k="Energised grids" v={`${net.energizedIslands} of ${net.islands}`} />
      </Section>
      <Section title="Legend">
        <div className="legend">
          <span><i className="lg on" /> Energised</span>
          <span><i className="lg off" /> Not connected to a source</span>
          <span><i className="lg build" /> Stringing</span>
          <span><i className="lg row" /> Centreline and ROW corridor</span>
          <div className="cl-legend">
            {(['v500', 'v350', 'v230', 'v138', 'v115', 'v69', 'v34', 'v13'] as VoltageId[]).map((v) => (
              <span key={v} title={`${VOLTAGES[v].label}: ${VOLTAGES[v].centerlineColor} · ±${VOLTAGES[v].rowHalfWidthM} m ROW`}>
                <i className="cl-dot" style={{ background: VOLTAGES[v].centerlineColor }} />{VOLTAGES[v].label.replace(' kV', '')}
              </span>
            ))}
          </div>
        </div>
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
      {busy ? <span>Reading ground elevations…</span> : missing > 0 && <button className="sb-warn" onClick={() => setLayout({ dock: true, dockTab: 'checks' })}>{missing} without ground elevation</button>}
      {tool !== 'select' && <span className="sb-more">Right-click or Esc to cancel</span>}
      <span><i className="cl-dot" style={{ background: VOLTAGES[voltage].color }} />{VOLTAGES[voltage].label}</span>
    </footer>
  );
}
