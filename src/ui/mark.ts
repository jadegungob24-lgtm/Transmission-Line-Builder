import { create } from 'zustand';

/** The exact place a design check is about, marked in the plan, the 3D view and the profile until it is cleared. */
export interface Mark {
  /** Key of the check record it belongs to. */
  key: string;
  lng: number;
  lat: number;
  /** The span it is on, and the distance from that span's structure `a` as a share of the span (0 to 1). */
  span?: string;
  t?: number;
  /** The structure it is at, when it is not along a span. */
  structure?: string;
  /** Elevations of the two things that are compared (m), e.g. conductor and ground. */
  z?: [number, number];
  label: string;
  bad: boolean;
}
export const useMark = create<{ mark: Mark | null }>()(() => ({ mark: null }));
export const setMark = (mark: Mark | null) => useMark.setState({ mark });
