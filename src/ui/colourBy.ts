import { create } from 'zustand';
import { COLOUR_BY, ColourBy } from '../network/resultColours';

// What the structures and spans on the map are coloured by. Kept in this browser, apart from the projects.

const KEY = 'phgrid.colourBy.v1';
function load(): ColourBy {
  try {
    const v = localStorage.getItem(KEY);
    return v && Object.keys(COLOUR_BY).includes(v) ? (v as ColourBy) : 'off';
  } catch {
    return 'off';
  }
}
export const useColourBy = create<{ by: ColourBy }>()(() => ({ by: load() }));
export function setColourBy(by: ColourBy) {
  useColourBy.setState({ by });
  try { localStorage.setItem(KEY, by); } catch { /* storage blocked: just not remembered */ }
}
