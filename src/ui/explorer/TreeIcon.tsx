import type { NodeKind } from '../../core/explorerTree';
import { Icon } from '../Icons';
import type { IconName } from '../iconData';

// The icon of a row in the Project Explorer, in the colour of its line or drawing.

const KIND: Record<NodeKind, IconName> = {
  folder: 'folder', group: 'layers', line: 'line', structure: 'suspension', station: 'substation', span: 'span', road: 'road', crossing: 'crossing',
  zone: 'landUse', note: 'note', drawing: 'drawing', pin: 'pin', path: 'path', area: 'draw',
};

export function TreeIcon({ kind, open, color }: { kind: NodeKind; open?: boolean; color?: string }) {
  return <span className="xt-icon" style={color ? { color } : undefined}><Icon name={kind === 'folder' && open ? 'folderOpen' : KIND[kind]} /></span>;
}
