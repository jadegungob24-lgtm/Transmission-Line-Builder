// Small line-art silhouettes for the construction menu (original drawings).
// Widths are in screen pixels (class "ico", workspace.css), so every icon has the same weight at any size.

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.25, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

function Lattice({ arms, gw2, heavy, banded }: { arms: 'dc' | 'sc'; gw2?: boolean; heavy?: boolean; banded?: boolean }) {
  const w = heavy ? 9 : 7;
  return (
    <g {...S}>
      <path d={`M${24 - w} 44 L22 18 M${24 + w} 44 L26 18 M22 18 L22 6 M26 18 L26 6`} />
      <path d={`M${24 - w + 1} 40 L${24 + w - 1} 32 M${24 + w - 1} 40 L${24 - w + 1} 32 M${24 - w + 2.5} 30 L${24 + w - 2.5} 22 M${24 + w - 2.5} 30 L${24 - w + 2.5} 22`} strokeWidth={0.8} />
      {arms === 'dc' ? (
        <path d="M22 20 L12 20 M26 20 L36 20 M22 14 L10 14 M26 14 L38 14 M22 8 L12 8 M26 8 L36 8" />
      ) : (
        <path d="M22 20 L12 20 M26 15 L36 15 M22 10 L12 10" />
      )}
      {heavy && <path d="M12 20 L12 23 M36 20 L36 23 M10 14 L10 17 M38 14 L38 17 M12 8 L12 11 M36 8 L36 11" strokeWidth={1.7} />}
      {gw2 ? <path d="M22 6 L16 3 M26 6 L32 3" /> : <path d="M22 6 L24 2 L26 6" />}
      {banded && <path d="M18 34 L30 34 M20 26 L28 26" stroke="#ff5a4a" strokeWidth={1.5} />}
    </g>
  );
}

/** Conductors pulling away on one side only: what sets a dead-end apart from an angle tower. */
function Tension({ y }: { y: number[] }) {
  return <path {...S} strokeWidth={1} d={y.map((v) => `M${v === 14 ? 38 : 36} ${v} L47 ${v + 5}`).join(' ')} />;
}

export function StructureIcon({ icon }: { icon: string }) {
  let body: JSX.Element;
  switch (icon) {
    case 'dc': body = <Lattice arms="dc" gw2 />; break;
    case 'sc': body = <Lattice arms="sc" />; break;
    case 'angle': body = <Lattice arms="dc" gw2 heavy />; break;
    case 'deadend': body = <g><Lattice arms="dc" gw2 heavy /><Tension y={[8, 14, 20]} /></g>; break;
    case 'scdeadend': body = <g><Lattice arms="sc" heavy /><Tension y={[12]} /></g>; break;
    case 'crossing': body = <Lattice arms="dc" gw2 heavy banded />; break;
    case 'diving':
      body = <g {...S}><path d="M4 8 C10 22 12 26 16 27 M44 8 C38 22 36 26 32 27" strokeWidth={0.8} strokeDasharray="2 2" /><path d="M2 12 L46 12" stroke="#ff5a4a" strokeWidth={1.25} /><path d="M8 44 L8 25 M24 44 L24 25 M40 44 L40 25 M6 25 L42 25 M6 28 L42 28" /><path d="M8 25 L8 20 M40 25 L40 20" /><path d="M14 28 L14 31 M19 28 L19 31 M29 28 L29 31 M34 28 L34 31" strokeWidth={1} /><path d="M2 44 L46 44" strokeDasharray="3 3" /></g>;
      break;
    case 'pole':
      body = <g {...S}><path d="M24 44 L24 4 M24 12 L16 14 M24 20 L32 22 M24 28 L16 30" /><circle cx="16" cy="14" r="1.4" /><circle cx="32" cy="22" r="1.4" /><circle cx="16" cy="30" r="1.4" /></g>;
      break;
    case 'poledc':
      body = <g {...S}><path d="M24 44 L24 4 M24 12 L14 9 M24 12 L34 9 M24 20 L12 17 M24 20 L36 17 M24 28 L14 25 M24 28 L34 25" /></g>;
      break;
    case 'dist':
      body = <g {...S}><path d="M24 44 L24 6 M12 9 L36 9 M18 9 L24 14 L30 9" /><path d="M13 9 L13 6 M30 9 L30 6 M35 9 L35 6" /><rect x="17" y="18" width="5" height="7" rx="1.5" /></g>;
      break;
    case 'substation':
      body = <g {...S}><path d="M4 42 L44 42" /><path d="M8 42 L8 14 M20 42 L20 14 M8 14 L20 14 M28 42 L28 14 M40 42 L40 14 M28 14 L40 14" /><rect x="11" y="30" width="7" height="9" /><rect x="30" y="30" width="7" height="9" /><path d="M6 22 L42 22" strokeDasharray="2 2" /></g>;
      break;
    case 'plant':
      body = <g {...S}><path d="M4 42 L44 42" /><path d="M8 42 L8 22 L30 22 L30 42" /><path d="M34 42 L35 6 L39 6 L40 42" /><path d="M35 14 L39 14" stroke="#ff5a4a" strokeWidth={1.5} /><path d="M37 4 C 39 1, 43 2, 44 0" strokeWidth={0.8} /></g>;
      break;
    case 'solar':
      body = <g {...S}><path d="M4 42 L44 42" /><path d="M6 34 L20 26 L28 30 L14 38 Z M22 38 L36 30 L44 34 L30 42" /><circle cx="36" cy="10" r="5" /><path d="M36 1 L36 3 M45 10 L43 10 M42 4 L41 5" /></g>;
      break;
    case 'connect':
      body = <g {...S}><path d="M8 44 L10 10 L12 44 M36 44 L38 10 L40 44" /><path d="M10 12 Q24 26 38 12 M10 18 Q24 32 38 18" /></g>;
      break;
    case 'route':
      body = <g {...S}><path d="M4 40 L6 26 L8 40 M21 34 L23 20 L25 34 M38 28 L40 14 L42 28" /><path d="M6 27 Q14 32 23 21 Q31 26 40 15" /><path d="M2 46 L46 46" strokeDasharray="3 3" /></g>;
      break;
    default:
      body = <g {...S}><circle cx="24" cy="24" r="12" /></g>;
  }
  return <svg className="ico" viewBox="0 0 48 48" width="100%" height="100%">{body}</svg>;
}

export function ToolIcon({ name }: { name: string }) {
  const p: Record<string, JSX.Element> = {
    select: <path d="M10 6 L10 36 L18 28 L24 40 L29 38 L23 26 L34 26 Z" />,
    move: <path d="M24 6 L24 42 M6 24 L42 24 M24 6 L19 11 M24 6 L29 11 M24 42 L19 37 M24 42 L29 37 M6 24 L11 19 M6 24 L11 29 M42 24 L37 19 M42 24 L37 29" />,
    bulldoze: <path d="M8 30 L30 30 L30 20 L22 20 L18 26 L8 26 Z M30 22 L40 18 L42 34 L30 32 M10 36 A3 3 0 1 0 10.1 36 M26 36 A3 3 0 1 0 26.1 36 M10 39 L26 39" />,
    top: <g><rect x="10" y="10" width="28" height="28" /><path d="M24 4 L24 10 M24 38 L24 44" /></g>,
    iso: <path d="M24 8 L40 16 L40 34 L24 42 L8 34 L8 16 Z M24 8 L24 24 M8 16 L24 24 L40 16 M24 24 L24 42" />,
    ground: <path d="M4 38 L44 38 M10 38 L14 14 L18 38 M30 38 L34 20 L38 38 M14 16 Q24 24 34 22" />,
    settings: <path d="M20 5 H28 L29 11 L34 14 L40 12 L44 19 L39 23 V25 L44 29 L40 36 L34 34 L29 37 L28 43 H20 L19 37 L14 34 L8 36 L4 29 L9 25 V23 L4 19 L8 12 L14 14 L19 11 Z M24 18 A6 6 0 1 0 24.1 18" />,
    help: <path d="M17 18 C17 10 31 10 31 18 C31 24 24 24 24 30 M24 36 L24 38" />,
    table: <path d="M7 9 H41 V39 H7 Z M7 17 H41 M7 25 H41 M7 32 H41 M17 9 V39 M29 9 V39" />,
    connect: <path d="M4 40 L4 14 M44 40 L44 14 M4 14 C17 26 31 26 44 14 M4 20 C17 32 31 32 44 20 M1 14 L7 14 M41 14 L47 14" />,
    unstring: <path d="M4 8 C16 14 32 14 44 8 M4 8 L4 40 M44 8 L44 40 M15 23 A5 5 0 1 0 15.1 23 M15 33 A5 5 0 1 0 15.1 33 M19 25 L33 37 M19 31 L33 19" />,
    ruler: <path d="M6 32 L32 6 L42 16 L16 42 Z M13 25 L17 29 M18 20 L21 23 M23 15 L27 19 M28 10 L31 13" />,
    draw: <path d="M8 40 L12 29 L32 9 L39 16 L19 36 Z M28 13 L35 20 M8 40 L19 36" />,
    road: <path d="M16 44 L21 4 M32 44 L27 4 M24 40 L24 34 M24 27 L24 21 M24 14 L24 9" />,
    stringing: <path d="M5 42 L8 10 L11 42 M37 42 L40 10 L43 42 M8 13 C18 24 30 24 40 13 M8 20 C18 31 30 31 40 20 M22 34 L26 34 M24 32 L24 36" />,
    pin: <path d="M24 44 C24 44 10 28 10 18 A14 14 0 0 1 38 18 C38 28 24 44 24 44 Z M24 13 A5 5 0 1 0 24.1 13" />,
    folder: <path d="M5 38 V11 H18 L22 16 H43 V38 Z M5 21 H43" />,
    save: <path d="M24 6 V29 M15 20 L24 29 L33 20 M7 32 V41 H41 V32" />,
    open: <path d="M24 29 V6 M15 15 L24 6 L33 15 M7 32 V41 H41 V32" />,
    import: <path d="M7 8 H26 M7 8 V40 H41 V24 M41 7 L21 27 M21 15 V27 H33" />,
    trash: <path d="M8 13 H40 M18 13 V7 H30 V13 M12 13 L14 42 H34 L36 13 M20 20 V35 M28 20 V35" />,
    globe: <path d="M24 5 A19 19 0 1 0 24.1 5 M5 24 H43 M24 5 C12 16 12 32 24 43 C36 32 36 16 24 5" />,
    cad: <path d="M24 6 V14 M24 14 L10 42 M24 14 L38 42 M14 33 Q24 39 34 33 M20 10 A4 4 0 1 0 28 10 A4 4 0 1 0 20 10" />,
    fit: <path d="M6 16 V6 H16 M32 6 H42 V16 M42 32 V42 H32 M16 42 H6 V32 M15 29 L33 19" />,
    sun: <path d="M24 15 A9 9 0 1 0 24.1 15 M24 4 V9 M24 39 V44 M4 24 H9 M39 24 H44 M10 10 L13 13 M35 35 L38 38 M38 10 L35 13 M13 35 L10 38" />,
    moon: <path d="M39 29 A17 17 0 1 1 19 9 A14 14 0 0 0 39 29 Z" />,
    undo: <path d="M16 10 L7 19 L16 28 M7 19 H29 A10 10 0 0 1 29 39 H18" />,
    redo: <path d="M32 10 L41 19 L32 28 M41 19 H19 A10 10 0 0 0 19 39 H30" />,
    layers: <path d="M24 7 L43 17 L24 27 L5 17 Z M5 25 L24 35 L43 25 M5 32 L24 42 L43 32" />,
    props: <path d="M6 12 H28 M36 12 H42 M32 7 V17 M6 24 H12 M20 24 H42 M16 19 V29 M6 36 H26 M34 36 H42 M30 31 V41" />,
    list: <path d="M8 12 H12 M18 12 H41 M8 24 H12 M18 24 H41 M8 36 H12 M18 36 H41" />,
    check: <path d="M7 25 L18 36 L41 12" />,
    north: <path d="M24 4 L32 40 L24 33 L16 40 Z" />,
  };
  return <svg className="ico" viewBox="0 0 48 48" width="100%" height="100%"><g {...S}>{p[name]}</g></svg>;
}
