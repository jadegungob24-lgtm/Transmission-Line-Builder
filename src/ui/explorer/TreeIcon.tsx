import type { NodeKind } from '../../core/explorerTree';

// Small icons for the explorer's rows, drawn on a 16 × 16 grid.

const P: Record<string, React.ReactNode> = {
  folder: <path d="M1.5 12.5v-9h4.6l1.4 1.8h7v7.2z" />,
  folderOpen: <><path d="M1.5 12.5v-9h4.6l1.4 1.8h5.4v2" /><path d="M1.5 12.5 3.6 7.3h11.2l-2 5.2z" /></>,
  group: <path d="M2 4h12M2 8h12M2 12h12" />,
  line: <><path d="M1.5 5.5Q8 10 14.5 5.5" /><path d="M1.5 3v10M14.5 3v10" /></>,
  structure: <path d="M8 1.5 4 14.5M8 1.5l4 13M3 5h10M6.5 6.5l4.2 4M9.5 6.5l-4.2 4" />,
  station: <path d="M2 14V6l6-4 6 4v8zM8.8 6 6.4 9.6h3.2L7.2 13" />,
  span: <><path d="M2 5q6 6 12 0" /><circle cx="2" cy="5" r="1" /><circle cx="14" cy="5" r="1" /></>,
  road: <path d="M5 2 2 14M11 2l3 12M8 3v2M8 7v2M8 11v2" />,
  crossing: <path d="M2 14 14 2M2 5.5h12M2 10.5h12" />,
  zone: <path d="M2 13.5h12M4 13.5v-6M8 13.5v-9M12 13.5v-6M2.5 7.5 4 5l1.5 2.5M10.5 7.5 12 5l1.5 2.5" />,
  note: <path d="M3 2h10v8l-3.5 4H3zM5.5 5.5h5M5.5 8.5h5" />,
  drawing: <path d="M1.5 4 6 2l4 2 4.5-2v10L10 14l-4-2-4.5 2zM6 2v10M10 4v10" />,
  pin: <><path d="M8 14.5S3.5 9.8 3.5 6.2a4.5 4.5 0 0 1 9 0C12.5 9.8 8 14.5 8 14.5z" fill="currentColor" fillOpacity="0.35" /><circle cx="8" cy="6.2" r="1.4" /></>,
  path: <path d="M2 13 6 5l4 5 4-7" />,
  area: <path d="M3 5l6-2.5L14 7l-2.5 6.5L4 12z" fill="currentColor" fillOpacity="0.25" />,
  eye: <><path d="M1 8s2.6-4.5 7-4.5S15 8 15 8s-2.6 4.5-7 4.5S1 8 1 8z" /><circle cx="8" cy="8" r="2" /></>,
  eyeSome: <><path d="M1 8s2.6-4.5 7-4.5S15 8 15 8s-2.6 4.5-7 4.5S1 8 1 8z" strokeDasharray="2.2 1.6" /><path d="M8 6a2 2 0 0 1 0 4z" fill="currentColor" /></>,
  eyeOff: <><path d="M1 8s2.6-4.5 7-4.5S15 8 15 8s-2.6 4.5-7 4.5S1 8 1 8z" opacity="0.5" /><path d="M2.5 14 13.5 2" /></>,
  dots: <path d="M8 3.2v.1M8 8v.1M8 12.7v.1" strokeWidth="2.4" />,
  several: <><path d="M1.5 3.5 3 5l2.5-3M1.5 10.5 3 12l2.5-3" /><path d="M8 4h6.5M8 11h6.5" /></>,
  folderMove: <path d="M8 12.5H1.5v-9h4.6l1.4 1.8h7V8M9 11.5h5.5M12.5 9.5l2 2-2 2" />,
  trash: <path d="M2.5 4.5h11M6 4.5v-2h4v2M4 4.5l.7 9h6.6l.7-9" />,
  target: <><circle cx="8" cy="8" r="4" /><path d="M8 1.5v4M8 10.5v4M1.5 8h4M10.5 8h4" /></>,
  search: <><circle cx="7" cy="7" r="4.5" /><path d="m10.4 10.4 4 4" /></>,
  newFolder: <path d="M8 12.5H1.5v-9h4.6l1.4 1.8h7V8M12 9.5v5M9.5 12h5" />,
  importFile: <path d="M8 2v8M5 7l3 3 3-3M2.5 10.5v3h11v-3" />,
};

export type IconName = NodeKind | 'folderOpen' | 'eye' | 'eyeSome' | 'eyeOff' | 'dots' | 'several' | 'folderMove' | 'trash' | 'target' | 'search' | 'newFolder' | 'importFile';
export function TreeIcon({ name, color }: { name: IconName; color?: string }) {
  return (
    <svg className="xt-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden style={color ? { color } : undefined}
      fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">{P[name]}</svg>
  );
}
