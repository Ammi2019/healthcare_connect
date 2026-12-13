// Saving, printing and sending the patient's health file from a phone.
// The file is turned into a PDF on the phone (expo-print). "Save or send" opens the phone's share
// sheet: Save to Files, WhatsApp, email, Bluetooth ... The web version is fileExport.web.ts.
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import type { PatientFile } from './api';
import { fileHtml, pdfName } from './fileHtml';

/** Make the PDF and open the share sheet to save or send it. */
export async function saveFilePdf(f: PatientFile) {
    const { uri } = await Print.printToFileAsync({ html: fileHtml(f) });
    // give it a readable name instead of a random one
    const named = new File(Paths.cache, pdfName(f));
    if (named.exists) named.delete();
    new File(uri).move(named);
    if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(named.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: 'Save or send your health file' });
    }
}

/** Any printable page (a prescription, a dispensing record) as a PDF, then the share sheet. */
export async function saveHtmlPdf(html: string, fileName: string, dialogTitle = 'Save or send') {
    const { uri } = await Print.printToFileAsync({ html });
    const named = new File(Paths.cache, fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`);
    if (named.exists) named.delete();
    new File(uri).move(named);
    if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(named.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle });
    }
}

/** Print on a printer the phone can reach. */
export async function printFile(f: PatientFile) {
    await Print.printAsync({ html: fileHtml(f) });
}

export const SAVE_LABEL = 'Download PDF';
export const SAVE_HINT = 'Makes a PDF you can save to your phone or send by WhatsApp or email.';
