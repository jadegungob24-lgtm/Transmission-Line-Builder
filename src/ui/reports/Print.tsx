import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { Report } from '../../core/reports';
import { Paper } from './Paper';

// Printing a report: a copy beside the app that only paper shows (as ui/sheets/Sheets.tsx does).

/** A text inside a style sheet. */
const quoted = (s: string) => `"${s.replace(/[\r\n\f]+/g, ' ').replace(/["\\]/g, '\\$&')}"`;
export const printCss = (r: Report) => `@page {
  size: A4 ${r.landscape ? 'landscape' : 'portrait'}; margin: 12mm 12mm 15mm;
  @bottom-left { content: ${quoted([r.project, r.title, r.line, r.revision && `Revision ${r.revision}`].filter(Boolean).join(' · '))}; font: 7.5pt Arial, sans-serif; }
  @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 7.5pt Arial, sans-serif; }
}
@media print {
  html, body { height: auto !important; overflow: visible !important; margin: 0 !important; background: #fff !important; }
  body > :not(.rep-print) { display: none !important; }
}`;

export function PrintReport({ report, onDone }: { report: Report; onDone: () => void }) {
  useEffect(() => {
    const style = document.createElement('style');
    style.textContent = printCss(report);
    const title = document.title;
    // time to lay out the pages before the browser takes its picture of them
    const t = window.setTimeout(() => {
      document.head.append(style);
      // the name offered for the PDF
      document.title = `${report.project} - ${report.title}`;
      window.addEventListener('afterprint', onDone);
      window.print();
    }, 100);
    return () => {
      window.clearTimeout(t);
      style.remove();
      document.title = title;
      window.removeEventListener('afterprint', onDone);
    };
  }, [report, onDone]);
  return createPortal(<div className="rep-print" aria-hidden="true"><Paper report={report} /></div>, document.body);
}
