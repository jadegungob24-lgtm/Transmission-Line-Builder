import { ICONS, IconName } from './iconData';

// Every icon of the app is drawn here, from the list in iconData.ts. They take the text colour, so
// they follow the theme. Icons only show: the button around one has the name, tooltip and key.

/** `turn` is where a chevron points; it swings there. Nothing = right. */
export function Icon({ name, turn, className }: { name: IconName; turn?: 'down' | 'up' | 'left'; className?: string }) {
  return (
    <svg
      className={`icon${turn ? ` ${turn}` : ''}${className ? ` ${className}` : ''}`} viewBox="0 0 24 24" aria-hidden focusable="false"
      fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: ICONS[name] }}
    />
  );
}

/** The `icon` of a structure type (catalog/structures.ts) or a stringing tool (stringingTools.ts). */
const STRUCTURE: Record<string, IconName> = {
  dc: 'suspension', sc: 'suspensionSc', angle: 'angle', deadend: 'deadEnd', scdeadend: 'deadEndSc', crossing: 'crossingTower', diving: 'diving',
  pole: 'steelPole', poledc: 'steelPole', dist: 'distPole', substation: 'substation', plant: 'plant', solar: 'solar',
  connect: 'string', unstring: 'unstring', route: 'autoRoute',
};

export const structureIcon = (icon: string): IconName => STRUCTURE[icon] ?? 'suspension';
export const StructureIcon = ({ icon }: { icon: string }) => <Icon name={structureIcon(icon)} />;
