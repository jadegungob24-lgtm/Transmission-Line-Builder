import { create } from 'zustand';
import { Condition, CONDITION_LABEL } from '../../core/lineDesign';

// What the plan and profile view shows. Remembered in this browser, not in the project.

interface ProfileView {
  mode: 'profile' | 'sheets';
  /** Horizontal scale 1:n on screen; 0 = the whole line fits the width. */
  zoom: number;
  blocks: boolean;
  wires: boolean;
  clearance: boolean;
  crossings: boolean;
  /** Land use along the foot of the profile. */
  zones: boolean;
  /** Trees, buildings, roads, rivers and underground parts. */
  notes: boolean;
  /** Satellite strip under the profile instead of the straight one. */
  map: boolean;
  /** Temperature the wires are drawn at. */
  at: Condition;
  /** Conditions whose lowest conductor is drawn as well, on screen only. */
  also: Condition[];
}

const KEY = 'phgrid.profile.v1';
export const ZOOMS = [0, 10000, 5000, 3000, 2000, 1000, 500];
export const CONDITIONS = Object.keys(CONDITION_LABEL) as Condition[];
const FLAGS = ['blocks', 'wires', 'clearance', 'crossings', 'zones', 'notes', 'map'] as const;
export type Flag = (typeof FLAGS)[number];

function load(): ProfileView {
  // hot by default: clearances are judged at the most sag
  const v: ProfileView = { mode: 'profile', zoom: 0, blocks: true, wires: true, clearance: true, crossings: true, zones: true, notes: true, map: true, at: 'hot', also: [] };
  try {
    const d = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (ZOOMS.includes(d.zoom)) v.zoom = d.zoom;
    if (CONDITIONS.includes(d.at)) v.at = d.at;
    if (Array.isArray(d.also)) v.also = CONDITIONS.filter((c) => d.also.includes(c));
    for (const k of FLAGS) if (typeof d[k] === 'boolean') v[k] = d[k];
  } catch {
    /* storage blocked: use the defaults */
  }
  return v;
}

export const useProfileView = create<ProfileView>()(() => load());
export const setProfileView = (p: Partial<ProfileView>) => {
  useProfileView.setState(p);
  try {
    const { mode: _mode, ...keep } = useProfileView.getState();
    localStorage.setItem(KEY, JSON.stringify(keep));
  } catch {
    /* storage blocked: the choice just isn't remembered */
  }
};
