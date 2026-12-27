import { useStore } from '../core/store';

/** Open Help: at the start, or at the list of keys. */
export function openHelp(keys = false) {
  useStore.getState().set({ showWelcome: true });
  if (keys) window.setTimeout(() => document.querySelector('.welcome .keys')?.scrollIntoView({ block: 'start' }), 60);
}
