import { useState } from 'react';
import { Category, defSupports, STRUCTURE_DEFS } from '../catalog/structures';
import { VOLTAGES, VoltageId } from '../catalog/voltages';
import { useStore } from '../core/store';
import { StructureIcon } from './Icons';

// Stringing (conductors, unstring, auto route) lives in the left tool panel.
type Tab = 'tower' | 'pole' | 'substation' | 'other';
const TABS: { id: Tab; label: string; key: string }[] = [
  { id: 'tower', label: 'Transmission Towers', key: 'F1' },
  { id: 'pole', label: 'Distribution Poles', key: 'F2' },
  { id: 'substation', label: 'Substations', key: 'F3' },
  { id: 'other', label: 'Other Infrastructure', key: 'F4' },
];


const VOLT_ORDER: VoltageId[] = ['v13', 'v34', 'v69', 'v115', 'v138', 'v230', 'v350', 'v500'];

export function Toolbar() {
  const [tab, setTab] = useState<Tab | null>('tower');
  const tool = useStore((s) => s.tool);
  const buildDefId = useStore((s) => s.buildDefId);
  const voltage = useStore((s) => s.voltage);
  const setTool = useStore((s) => s.setTool);
  const setVoltage = useStore((s) => s.setVoltage);
  const [hover, setHover] = useState<{ name: string; desc: string; extra?: string } | null>(null);

  const defs = STRUCTURE_DEFS.filter((d) => d.category === (tab as Category) && !d.hidden);
  const activeDef = buildDefId ? STRUCTURE_DEFS.find((d) => d.id === buildDefId) : null;
  const allowed = (v: VoltageId) => !activeDef || defSupports(activeDef, v);

  return (
    <div className="toolbar">
      {hover && (
        <div className="tooltip panel">
          <b>{hover.name}</b>
          <p>{hover.desc}</p>
          {hover.extra && <p className="muted">{hover.extra}</p>}
        </div>
      )}
      <div className="toolbar-head">
        <div className="tabs">
          {TABS.map((t) => (
            <button key={t.id} className={`tab ${tab === t.id ? 'on' : ''}`} onClick={() => setTab(tab === t.id ? null : t.id)} title={t.key}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="volts">
          <span className="muted">Voltage</span>
          {VOLT_ORDER.map((v) => (
            <button
              key={v}
              className={`volt ${voltage === v ? 'on' : ''}`}
              style={{ ['--vc' as string]: VOLTAGES[v].color, ['--vt' as string]: VOLTAGES[v].textColor }}
              disabled={!allowed(v)}
              onClick={() => setVoltage(v)}
            >
              {VOLTAGES[v].label}
            </button>
          ))}
        </div>
      </div>
      {tab && (
        <div className="cards panel">
          {defs.map((d) => {
                const on = tool === 'build' && buildDefId === d.id;
                const vs = d.voltages === 'any' ? 'All voltages' : d.voltages.map((v) => VOLTAGES[v].label).join(' · ');
                const accent = d.nominalVoltage ? VOLTAGES[d.nominalVoltage].color : undefined;
                return (
                  <button
                    key={d.id}
                    className={`card ${on ? 'on' : ''}`}
                    style={accent ? { borderTop: `3px solid ${accent}` } : undefined}
                    onClick={() => {
                      setTool(on ? 'select' : 'build', on ? null : d.id);
                      if (!on && d.nominalVoltage) setVoltage(d.nominalVoltage);
                    }}
                    onMouseEnter={() => setHover({
                      name: d.name, desc: d.description,
                      extra: `${vs}${d.areaHa != null && d.footprint ? ` · ${d.areaHa.toFixed(1)} ha (${d.footprint[0]}×${d.footprint[1]} m)` : ''}${d.capacityMW ? ` · ${d.capacityMW} MW` : ''}${d.loadMW ? ` · ${d.loadMW} MW load` : ''}${d.maxAngle != null ? ` · max angle ${d.maxAngle}°` : ''}`,
                    })}
                    onMouseLeave={() => setHover(null)}
                  >
                    <div className="card-icon"><StructureIcon icon={d.icon} /></div>
                    <div className="card-name">{d.short}</div>
                    {d.areaHa != null && <div className="card-sub">{d.areaHa.toFixed(1)} ha</div>}
                  </button>
                );
              })}
        </div>
      )}
    </div>
  );
}
