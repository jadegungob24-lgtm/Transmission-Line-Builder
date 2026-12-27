import { setLayout } from './layout';
import { Modal } from './Modal';
import { Icon } from './Icons';

// Every key and mouse control in one list: opened with ? and shown in Help.

type Item = [keys: string, does: string];
const GROUPS: { name: string; items: Item[] }[] = [
  {
    name: 'Tools', items: [
      ['V', 'Select'], ['M', 'Move'], ['X', 'Delete by clicking'], ['C', 'String conductors'], ['K', 'Unstring'], ['G', 'Access roads'], ['L', 'Ruler'], ['P', 'Draw shapes'],
      ['F1–F4', 'Towers, poles, substations, plants'], ['[ ]', 'Change the voltage'],
    ],
  },
  {
    name: 'Editing', items: [
      ['Ctrl+Z', 'Undo'], ['Ctrl+Y', 'Redo'], ['Delete', 'Delete what is selected. Several objects: it asks first'], ['T', 'Turn a structure'], ['Shift+T', 'Turn it the other way'],
      ['Enter', 'Finish a shape, or save the changes'], ['Esc', 'Cancel, end the line or clear the selection'],
    ],
  },
  {
    name: 'Selecting', items: [
      ['Click', 'Place or select'], ['Ctrl+Click', 'Add or take out one'], ['Shift+Click', 'Select up to there, in the Project Explorer'], ['Ctrl+A', 'Select all, in the Project Explorer'],
      ['Space', 'Hide or show, in the Project Explorer'], ['F2', 'Rename, in the Project Explorer'], ['Double-click', 'Fly to it and orbit'],
    ],
  },
  {
    name: 'Views', items: [
      ['1 2 3', 'Top, 3D, ground'], ['R', 'Reset the view'], ['N', 'Face north'], ['U', 'Look straight down'], ['W A S D', 'Pan, or use the arrow keys'], ['Q E', 'Turn the view'],
      ['Shift+Arrows', 'Turn and tilt'], ['+ −', 'Zoom'],
    ],
  },
  {
    name: 'Mouse on the map', items: [
      ['Left-drag', 'Pan'], ['Right-drag', 'Zoom'], ['Middle-drag', 'Turn and tilt, or hold Ctrl and drag'], ['Wheel', 'Zoom to the pointer'], ['Right-click', 'Cancel or end the line'],
    ],
  },
  { name: 'Spot, in the profile', items: [['← →', 'Move the selected structure 1 m'], ['Shift+Arrows', 'Move it 10 m'], ['Enter', 'Apply'], ['Esc', 'Put it back, or end Spot']] },
  { name: 'App', items: [['/', 'Search tools, structures and places, or press Ctrl+F'], ['?', 'This list'], ['Double-click', 'On a tool tab: hide or show the tools']] },
];

export function ShortcutList() {
  return (
    <div className="keys">
      {GROUPS.map((g) => (
        <section key={g.name}>
          <h3>{g.name}</h3>
          <dl>
            {g.items.map(([k, does]) => <div key={k + does}><dt>{k.split(' ').map((q) => <kbd key={q}>{q}</kbd>)}</dt><dd>{does}</dd></div>)}
          </dl>
        </section>
      ))}
    </div>
  );
}

export function Shortcuts() {
  const close = () => setLayout({ shortcuts: false });
  return (
    <Modal label="Keyboard and mouse" className="keys-dlg" onClose={close}>
      <div className="info-head"><b>Keyboard and mouse</b><button className="x" onClick={close} title="Close (Esc)" aria-label="Close"><Icon name="close" /></button></div>
      <ShortcutList />
    </Modal>
  );
}
