// Web version of fileExport.ts: the browser's print window, where "Save as PDF" downloads it.
import type { PatientFile } from './api';
import { fileHtml } from './fileHtml';

function printHtml(html: string) {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    doc.open(); doc.write(html); doc.close();
    setTimeout(() => {
        frame.contentWindow!.focus();
        frame.contentWindow!.print();
        setTimeout(() => frame.remove(), 1000);
    }, 250);
}

export async function saveFilePdf(f: PatientFile) { printHtml(fileHtml(f)); }
/** Any printable page (a prescription, a dispensing record): the print window, where "Save as PDF" downloads it. */
export async function saveHtmlPdf(html: string, _fileName?: string, _dialogTitle?: string) { printHtml(html); }
export async function printFile(f: PatientFile) { printHtml(fileHtml(f)); }

export const SAVE_LABEL = 'Download PDF';
export const SAVE_HINT = 'Opens the print window: choose "Save as PDF" to download it.';
