import type { VoltageId } from '../catalog/voltages';

export interface Structure {
  id: string;
  defId: string;
  voltage: VoltageId;
  lng: number;
  lat: number;
  /** Heading of the structure's "along line" axis, degrees clockwise from north. */
  rotation: number;
  /** True once the player rotated it by hand; auto-orientation then leaves it alone. */
  manualRot: boolean;
  /** Ground elevation in metres, sampled from the terrain. */
  elev: number;
  builtAt: number;
  /** Structure number in its project (T-001, T-002 …), in the order it was plotted. */
  no?: number;
  /** Insulator string length (m); omitted = the standard length for the voltage class. */
  insLen?: number;
  /** Name given by the user; omitted = the automatic number (T-001 …). */
  name?: string;
  /** Type code on the drawings, e.g. "SC-C-BB+BLE"; omitted = the catalog type's name. */
  typeCode?: string;
  /** Total height above ground (m); omitted = the catalog height. */
  heightM?: number;
  /** Extensions that raise the tower (m), on top of its basic height. The total height and typed wire heights already contain them. */
  ext?: import('./extensions').Extension;
  /** The entry of the tower type table chosen for it, by its key; omitted = found by the type code. */
  towerId?: string;
  /** Heights above ground where the wires attach (m); omitted = from the catalog model. */
  attach?: AttachHeights;
  /** Surveyed ground elevation and where it was taken. It stops applying when the structure moves away. */
  survey?: { z: number; lng: number; lat: number };
  /** Entries of the Structure List that the drawing does not show. */
  list?: ListDetails;
}

export interface ListDetails {
  /** Body extension as written on the schedule, e.g. "BTB+4.5BE". `Structure.ext` has the length that counts. */
  body?: string;
  /** Leg extensions A to D. */
  legs?: [string, string, string, string];
  soil?: string;
  remarks?: string;
  /** Hardware counts entered by hand, by column; the others are worked out. */
  hw?: Record<string, number>;
}

export interface AttachHeights {
  gw: number;
  top: number;
  mid: number;
  low: number;
}

/** A Google Earth file shown on the map as-is (a reference drawing, not structures). */
export interface Overlay {
  id: string;
  name: string;
  visible: boolean;
  items: import('./kmlImport').OverlayItem[];
  bounds: [number, number, number, number];
  /** Shapes drawn in the app with the Draw tool (not imported). */
  drawn?: boolean;
}

export interface ProjectMeta {
  id: string;
  name: string;
  created: number;
  updated: number;
}

export interface Span {
  id: string;
  a: string;
  b: string;
  voltage: VoltageId;
  /** Bays occupied at each end when that end is a station (exclusive bays). */
  slotsA: number[];
  slotsB: number[];
  builtAt: number;
  /** This span's own catenary constants (m), as in WireConstants; omitted = the line's. */
  C?: number;
  gwC?: number;
  hotC?: number;
  hotGwC?: number;
  coldC?: number;
  coldGwC?: number;
  windC?: number;
  windGwC?: number;
}

export type Tool = 'select' | 'build' | 'connect' | 'route' | 'move' | 'bulldoze' | 'unstring' | 'ruler' | 'draw' | 'road';

/** existing = existing access road · proposed = proposed access road · public = existing public road. */
export type RoadClass = 'existing' | 'proposed' | 'public';

/** A road vertex. `st` = attached to that structure: the vertex follows it. */
export interface RoadPt {
  lng: number;
  lat: number;
  st?: string;
}

/** An access road drawn on the map (managed apart from the line structures). */
export interface Road {
  id: string;
  /** Number in its project (AR-01 …). */
  no: number;
  /** Name given by the user; omitted = "AR-01" etc. */
  name?: string;
  cls: RoadClass;
  /** Carriageway width (m). */
  widthM: number;
  pts: RoadPt[];
  /** Notes kept with the road (shown in the list, not on the map). */
  remarks?: string;
  /** Hidden on the map (still listed, saved and exported). */
  hidden?: boolean;
}

export interface Selection {
  kind: 'structure' | 'span';
  id: string;
}
