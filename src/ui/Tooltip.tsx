import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// One tooltip for everything that has a title: it comes sooner than the browser's own, also
// for the keyboard, and shows the shortcut as a key. The title is taken off while it is on
// show (or the browser would add its own) and put back after.

const WAIT_MS = 350;
/** Rows pass under the pointer all the time, so theirs wait longer. */
const WAIT_ROW_MS = 700;
/** What opens under a button; its tip would lie over the first choice. */
const OPEN = '.xt-menu, .rmenu, .proj-menu, .pp-show, .sg-cols, .search-drop';
const KEY = '(?:(?:Ctrl|Shift|Alt)\\+)?(?:[A-Z0-9?/]|F\\d\\d?|Esc|Enter|Delete|Del|Space|\\[ and \\]|[↑↓−+](?: / Page (?:Up|Down))?)';
const SHORTCUT = new RegExp(`\\s*\\(\\s*(${KEY})(?: to change)?\\s*\\)`);

/** Take the shortcut out of "Select and inspect (V)". */
export function splitTip(title: string): { text: string; key?: string } {
  const m = SHORTCUT.exec(title);
  return m ? { text: title.replace(m[0], ''), key: m[1].trim() } : { text: title };
}

interface Tip { text: string; key?: string; box: DOMRect }

export function Tooltips() {
  const [tip, setTip] = useState<Tip | null>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const el = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let on: { el: HTMLElement; title: string } | null = null;
    let timer = 0;
    const off = () => {
      window.clearTimeout(timer);
      if (on && !on.el.hasAttribute('title')) on.el.setAttribute('title', on.title);
      on = null;
      setTip(null);
    };
    const begin = (target: EventTarget | null, wait: number, at?: { x: number; y: number }) => {
      const t = target instanceof Element ? target.closest<HTMLElement>('[title]') : null;
      if (on && target instanceof Node && on.el.contains(target) && !t) return;
      if (t && on?.el === t) return;
      off();
      const title = t?.getAttribute('title');
      if (!t || !title || !(t instanceof HTMLElement)) return;
      on = { el: t, title };
      t.removeAttribute('title');
      timer = window.setTimeout(() => {
        if (!t.isConnected) return off();
        const menu = document.querySelector(OPEN);
        if (menu && !menu.contains(t)) return off();
        const r = t.getBoundingClientRect();
        // beside the pointer on something large, else beside the button
        const box = at && (r.width > 320 || r.height > 80) ? new DOMRect(at.x, at.y - 4, 1, 18) : r;
        // the app may have changed the title since (a step undone, a panel hidden)
        if (on) on.title = t.getAttribute('title') ?? title;
        const { text, key } = splitTip(on?.title ?? title);
        t.removeAttribute('title');
        setTip({ text, key, box });
      }, wait);
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || e.buttons) return;
      begin(e.target, e.target instanceof Element && e.target.closest('.xt-row, .sg-row, tbody tr') ? WAIT_ROW_MS : WAIT_MS, { x: e.clientX, y: e.clientY });
    };
    const focus = (e: FocusEvent) => { if (e.target instanceof Element && e.target.matches(':focus-visible')) begin(e.target, WAIT_MS); };
    window.addEventListener('pointerover', over);
    window.addEventListener('focusin', focus);
    window.addEventListener('focusout', off);
    window.addEventListener('pointerdown', off, true);
    window.addEventListener('keydown', off, true);
    window.addEventListener('scroll', off, true);
    window.addEventListener('blur', off);
    document.documentElement.addEventListener('pointerleave', off);
    return () => {
      off();
      window.removeEventListener('pointerover', over);
      window.removeEventListener('focusin', focus);
      window.removeEventListener('focusout', off);
      window.removeEventListener('pointerdown', off, true);
      window.removeEventListener('keydown', off, true);
      window.removeEventListener('scroll', off, true);
      window.removeEventListener('blur', off);
      document.documentElement.removeEventListener('pointerleave', off);
    };
  }, []);

  useLayoutEffect(() => {
    if (!tip) return;
    const { offsetWidth: w, offsetHeight: h } = el.current!;
    const { left, width, top, bottom } = tip.box;
    const below = bottom + 7 + h <= window.innerHeight - 4;
    setPos({ x: Math.max(6, Math.min(left + width / 2 - w / 2, window.innerWidth - w - 6)), y: below ? bottom + 7 : Math.max(4, top - h - 7) });
  }, [tip]);

  if (!tip) return null;
  return createPortal(
    <div ref={el} className="tip" role="tooltip" style={{ left: pos.x, top: pos.y }}>
      {tip.key && <kbd>{tip.key}</kbd>}
      <span>{tip.text}</span>
    </div>, document.body,
  );
}
