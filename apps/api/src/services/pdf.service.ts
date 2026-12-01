export interface ReportContentSnapshot {
  schemaVersion: number;
  templateVersion: string;
  orderId: string;
  orderNumber: string;
  timezone: string;
  version: number;
  isPartial: boolean;
  correctionReason?: string | null;
  generatedAt: string;
  lab: {
    name: string;
    tagline?: string | null;
    phone: string;
    email?: string | null;
    address: string;
    city: string;
    country: string;
    reportHeader?: string | null;
    reportFooter?: string | null;
  };
  patient: {
    patientNumber: string;
    fullName: string;
    gender: string;
    age?: string | null;
    dateOfBirth?: string | null;
    ageEstimated?: boolean;
    phone?: string | null;
    correctionReason?: string | null;
    originalSnapshot?: Record<string, any> | null;
  };
  referringDoctor?: string | null;
  results: Array<{
    orderItemId: string;
    resultSetId: string;
    revision: number;
    testCode: string;
    testName: string;
    sampleType: string;
    samples: Array<{
      barcode: string;
      collectedAt?: string | null;
      receivedAt?: string | null;
    }>;
    enteredByName: string;
    reviewerName: string;
    decidedAt: string;
    technicianNotes?: string | null;
    values: Array<{
      parameterName: string;
      displayValue: string;
      unit?: string | null;
      referenceRange: string;
      rangeFlag: string;
      comment?: string | null;
    }>;
  }>;
  pendingTests: Array<{
    testCode: string;
    testName: string;
    sampleType: string;
    status: string;
  }>;
  cancelledTests: Array<{
    testCode: string;
    testName: string;
  }>;
}

function escapePdfText(input: string): string {
  // Strip non-ASCII control characters and escape PDF literal string delimiters
  const ascii = input.replace(/[^\x20-\x7E]/g, ' ');
  return ascii.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrapText(text: string, maxChars: number): string[] {
  const words = (text || '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if ((current ? current.length + 1 : 0) + w.length <= maxChars) {
      current = current ? `${current} ${w}` : w;
    } else {
      if (current) lines.push(current);
      if (w.length > maxChars) {
        for (let i = 0; i < w.length; i += maxChars) {
          lines.push(w.slice(i, i + maxChars));
        }
        current = '';
      } else {
        current = w;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

function formatFlagLabel(flag: string): string {
  switch (flag) {
    case 'critical_low':
      return 'CRITICAL LOW';
    case 'critical_high':
      return 'CRITICAL HIGH';
    case 'low':
      return 'LOW';
    case 'high':
      return 'HIGH';
    case 'abnormal':
      return 'ABNORMAL';
    case 'normal':
      return 'Normal';
    default:
      return '-';
  }
}

function formatInTimezone(iso: string | null | undefined, tz: string): string {
  if (!iso) return 'N/A';
  try {
    const d = new Date(iso);
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: tz || 'Asia/Karachi',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).format(d);
  } catch {
    return iso;
  }
}

/**
 * Pure-TypeScript multi-page PDF 1.4 generator for clinical laboratory reports.
 * Produces deterministic, self-contained PDF bytes without external browser/font dependencies.
 */
export class PdfService {
  static async generateReportPdf(snapshot: ReportContentSnapshot): Promise<Buffer> {
    if (!snapshot || !snapshot.orderNumber) {
      throw new Error('Invalid report snapshot for PDF generation');
    }

    const PAGE_WIDTH = 595; // A4 width in pt
    const PAGE_HEIGHT = 842; // A4 height in pt
    const LEFT = 40;
    const RIGHT = 555;
    const BOTTOM_LIMIT = 65;

    const pages: string[][] = [[]];
    let y = PAGE_HEIGHT - 45;

    const currentOps = () => pages[pages.length - 1];

    const newPage = () => {
      pages.push([]);
      y = PAGE_HEIGHT - 45;
      drawText(LEFT, y, `${snapshot.lab.name} - Order ${snapshot.orderNumber} (Version ${snapshot.version})`, 8, false, '0.4 0.45 0.5');
      y -= 18;
      drawLine(LEFT, y, RIGHT, y, '0.85 0.88 0.9');
      y -= 16;
    };

    const ensureSpace = (needed: number) => {
      if (y - needed < BOTTOM_LIMIT) {
        newPage();
      }
    };

    const drawText = (
      x: number,
      yPos: number,
      text: string,
      fontSize: number = 10,
      bold: boolean = false,
      rgb: string = '0.1 0.14 0.2'
    ) => {
      const font = bold ? 'F2' : 'F1';
      currentOps().push(
        `BT /${font} ${fontSize} Tf ${rgb} rg 1 0 0 1 ${x.toFixed(1)} ${yPos.toFixed(1)} Tm (${escapePdfText(text)}) Tj ET`
      );
    };

    const drawLine = (x1: number, y1: number, x2: number, y2: number, rgb: string = '0.8 0.84 0.88', width: number = 0.75) => {
      currentOps().push(`${width} w ${rgb} RG ${x1.toFixed(1)} ${y1.toFixed(1)} m ${x2.toFixed(1)} ${y2.toFixed(1)} l S`);
    };

    const drawRect = (x: number, yPos: number, w: number, h: number, fillRgb: string) => {
      currentOps().push(`${fillRgb} rg ${x.toFixed(1)} ${yPos.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f`);
    };

    // Header banner
    drawRect(LEFT, y - 54, RIGHT - LEFT, 60, '0.05 0.42 0.42');
    drawText(LEFT + 12, y - 14, snapshot.lab.name.toUpperCase(), 15, true, '1 1 1');
    if (snapshot.lab.tagline) {
      drawText(LEFT + 12, y - 28, snapshot.lab.tagline, 9, false, '0.85 0.95 0.95');
    }
    const contactLine = `${snapshot.lab.address}, ${snapshot.lab.city} | Tel: ${snapshot.lab.phone}`;
    drawText(LEFT + 12, y - 42, contactLine, 8, false, '0.85 0.95 0.95');
    y -= 70;

    if (snapshot.lab.reportHeader) {
      drawText(LEFT, y, snapshot.lab.reportHeader, 8, true, '0.05 0.35 0.35');
      y -= 14;
    }

    // Status Banner (Partial / Amended)
    const bannerParts: string[] = [];
    bannerParts.push(`REPORT VERSION ${snapshot.version}`);
    bannerParts.push(snapshot.isPartial ? 'PARTIAL REPORT (PENDING TESTS REMAIN)' : 'FINAL REPORT');
    if (snapshot.correctionReason) {
      bannerParts.push('AMENDED / CORRECTED');
    }
    drawRect(LEFT, y - 16, RIGHT - LEFT, 20, snapshot.isPartial || snapshot.correctionReason ? '0.99 0.95 0.85' : '0.94 0.97 0.97');
    drawText(LEFT + 8, y - 10, bannerParts.join('  |  '), 9, true, snapshot.isPartial || snapshot.correctionReason ? '0.55 0.3 0.05' : '0.05 0.35 0.35');
    y -= 26;

    if (snapshot.correctionReason) {
      for (const line of wrapText(`Correction / Amendment Reason: ${snapshot.correctionReason}`, 95)) {
        ensureSpace(14);
        drawText(LEFT, y, line, 8.5, true, '0.55 0.25 0.05');
        y -= 12;
      }
      y -= 4;
    }

    // Patient & Order Metadata Box
    drawRect(LEFT, y - 62, RIGHT - LEFT, 66, '0.97 0.98 0.99');
    drawLine(LEFT, y + 4, RIGHT, y + 4, '0.85 0.88 0.9');
    drawLine(LEFT, y - 62, RIGHT, y - 62, '0.85 0.88 0.9');

    drawText(LEFT + 10, y - 10, `Patient: ${snapshot.patient.fullName}`, 10, true);
    drawText(LEFT + 300, y - 10, `Order #: ${snapshot.orderNumber}`, 10, true);

    const ageLabel = snapshot.patient.dateOfBirth
      ? `DOB: ${snapshot.patient.dateOfBirth}${snapshot.patient.ageEstimated ? ' (Est.)' : ''}`
      : snapshot.patient.age || 'Age: Unknown';
    drawText(LEFT + 10, y - 25, `MRN / ID: ${snapshot.patient.patientNumber}   |   Sex: ${snapshot.patient.gender}   |   ${ageLabel}`, 8.5, false);
    drawText(LEFT + 300, y - 25, `Released: ${formatInTimezone(snapshot.generatedAt, snapshot.timezone)}`, 8.5, false);

    drawText(LEFT + 10, y - 40, `Phone: ${snapshot.patient.phone || 'N/A'}`, 8.5, false);
    drawText(LEFT + 300, y - 40, `Ref. Doctor: ${snapshot.referringDoctor || 'Self'}`, 8.5, false);

    if (snapshot.patient.correctionReason) {
      drawText(LEFT + 10, y - 54, `Identity Correction Note: ${snapshot.patient.correctionReason}`, 8, true, '0.55 0.25 0.05');
    }
    y -= 78;

    // Results Sections
    for (const testRes of snapshot.results) {
      ensureSpace(75);
      drawRect(LEFT, y - 16, RIGHT - LEFT, 20, '0.92 0.95 0.96');
      drawText(LEFT + 8, y - 10, `${testRes.testName} (${testRes.testCode})`, 10, true, '0.05 0.25 0.3');
      drawText(LEFT + 340, y - 10, `Specimen: ${testRes.sampleType} (Rev ${testRes.revision})`, 8.5, false, '0.25 0.35 0.4');
      y -= 24;

      if (testRes.samples.length > 0) {
        const sampleSummary = testRes.samples
          .map((s) => `${s.barcode}${s.collectedAt ? ` (Collected: ${formatInTimezone(s.collectedAt, snapshot.timezone)})` : ''}`)
          .join(', ');
        for (const sLine of wrapText(`Sample(s): ${sampleSummary}`, 95)) {
          ensureSpace(14);
          drawText(LEFT + 4, y, sLine, 8, false, '0.35 0.4 0.45');
          y -= 12;
        }
      }

      // Table Header
      ensureSpace(22);
      drawLine(LEFT, y + 6, RIGHT, y + 6, '0.7 0.75 0.8');
      drawText(LEFT + 4, y - 4, 'PARAMETER', 8, true, '0.3 0.35 0.4');
      drawText(LEFT + 190, y - 4, 'RESULT', 8, true, '0.3 0.35 0.4');
      drawText(LEFT + 275, y - 4, 'UNIT', 8, true, '0.3 0.35 0.4');
      drawText(LEFT + 345, y - 4, 'REFERENCE RANGE', 8, true, '0.3 0.35 0.4');
      drawText(LEFT + 465, y - 4, 'FLAG', 8, true, '0.3 0.35 0.4');
      y -= 10;
      drawLine(LEFT, y, RIGHT, y, '0.7 0.75 0.8');
      y -= 13;

      for (const val of testRes.values) {
        ensureSpace(24);
        const flagLabel = formatFlagLabel(val.rangeFlag);
        const isAbnormal = val.rangeFlag !== 'normal' && val.rangeFlag !== 'not_applicable';
        const valColor = isAbnormal ? '0.72 0.1 0.1' : '0.1 0.14 0.2';

        drawText(LEFT + 4, y, val.parameterName.slice(0, 34), 9, false);
        drawText(LEFT + 190, y, val.displayValue.slice(0, 16), 9, isAbnormal, valColor);
        drawText(LEFT + 275, y, (val.unit || '-').slice(0, 12), 8.5, false, '0.3 0.35 0.4');
        drawText(LEFT + 345, y, (val.referenceRange || '-').slice(0, 22), 8.5, false, '0.3 0.35 0.4');
        drawText(LEFT + 465, y, flagLabel, 8.5, isAbnormal, isAbnormal ? '0.72 0.1 0.1' : '0.1 0.45 0.3');
        y -= 14;

        if (val.comment) {
          for (const cLine of wrapText(`Note: ${val.comment}`, 88)) {
            ensureSpace(12);
            drawText(LEFT + 14, y, cLine, 8, false, '0.35 0.4 0.45');
            y -= 11;
          }
        }
      }

      if (testRes.technicianNotes) {
        for (const nLine of wrapText(`Lab Notes: ${testRes.technicianNotes}`, 92)) {
          ensureSpace(12);
          drawText(LEFT + 4, y, nLine, 8, false, '0.35 0.4 0.45');
          y -= 11;
        }
      }

      ensureSpace(18);
      drawText(
        LEFT + 4,
        y - 2,
        `Entered by: ${testRes.enteredByName}   |   Approved by: ${testRes.reviewerName} (${formatInTimezone(testRes.decidedAt, snapshot.timezone)})`,
        7.5,
        false,
        '0.35 0.4 0.45'
      );
      y -= 18;
    }

    // Pending Tests Notice (Partial Release)
    if (snapshot.pendingTests.length > 0) {
      ensureSpace(45);
      drawRect(LEFT, y - 16, RIGHT - LEFT, 20, '0.99 0.94 0.85');
      drawText(LEFT + 8, y - 10, 'PENDING / INCOMPLETE TESTS (NOT YET REPORTED)', 9, true, '0.6 0.3 0.05');
      y -= 24;
      for (const p of snapshot.pendingTests) {
        ensureSpace(14);
        drawText(LEFT + 8, y, `- ${p.testName} (${p.testCode}) — Status: ${p.status}`, 8.5, false, '0.4 0.25 0.1');
        y -= 13;
      }
      y -= 6;
    }

    if (snapshot.cancelledTests.length > 0) {
      ensureSpace(30);
      drawText(LEFT + 4, y, 'Cancelled Tests: ' + snapshot.cancelledTests.map((c) => `${c.testName} (${c.testCode})`).join(', '), 8, false, '0.45 0.45 0.5');
      y -= 14;
    }

    // Footer on every page
    const totalPages = pages.length;
    pages.forEach((ops, idx) => {
      const footerLines = wrapText(
        snapshot.lab.reportFooter || 'This report is electronically verified and does not require a physical signature.',
        95
      );
      ops.push(`0.75 w 0.82 0.85 0.88 RG ${LEFT} 52 m ${RIGHT} 52 l S`);
      footerLines.slice(0, 2).forEach((line, li) => {
        ops.push(`BT /F1 7.5 Tf 0.4 0.45 0.5 rg 1 0 0 1 ${LEFT} ${40 - li * 10} Tm (${escapePdfText(line)}) Tj ET`);
      });
      ops.push(
        `BT /F1 7.5 Tf 0.4 0.45 0.5 rg 1 0 0 1 ${RIGHT - 65} 40 Tm (Page ${idx + 1} of ${totalPages}) Tj ET`
      );
    });

    // Assemble PDF 1.4 objects
    const objects: string[] = [];
    const addObj = (body: string): number => {
      objects.push(body);
      return objects.length; // 1-based PDF object ID
    };

    const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
    const pagesPlaceholderId = addObj(''); // filled after page objects

    const pageIds: number[] = [];
    for (const ops of pages) {
      const streamData = ops.join('\n');
      const contentId = addObj(`<< /Length ${Buffer.byteLength(streamData, 'latin1')} >>\nstream\n${streamData}\nendstream`);
      const pageId = addObj(
        `<< /Type /Page /Parent ${pagesPlaceholderId} 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`
      );
      pageIds.push(pageId);
    }

    objects[pagesPlaceholderId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
    const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesPlaceholderId} 0 R >>`);

    const chunks: string[] = ['%PDF-1.4\n'];
    const offsets: number[] = [0];
    let byteOffset = Buffer.byteLength(chunks[0], 'latin1');

    for (let i = 0; i < objects.length; i++) {
      offsets.push(byteOffset);
      const objStr = `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
      chunks.push(objStr);
      byteOffset += Buffer.byteLength(objStr, 'latin1');
    }

    const xrefOffset = byteOffset;
    const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
    for (let i = 1; i <= objects.length; i++) {
      xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
    }
    const trailer = `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    chunks.push(xrefLines.join(''), trailer);

    return Buffer.from(chunks.join(''), 'latin1');
  }

  static async generateReceiptPdf(receiptData: any): Promise<Buffer> {
    if (!receiptData || !receiptData.receiptNumber) {
      throw new Error('Invalid receipt snapshot for PDF generation');
    }

    const PAGE_WIDTH = 595;
    const PAGE_HEIGHT = 842;
    const LEFT = 40;
    const RIGHT = 555;
    const ops: string[] = [];
    let y = PAGE_HEIGHT - 45;

    const drawText = (
      x: number,
      yPos: number,
      text: string,
      fontSize: number = 10,
      bold: boolean = false,
      rgb: string = '0.1 0.14 0.2'
    ) => {
      const font = bold ? 'F2' : 'F1';
      ops.push(
        `BT /${font} ${fontSize} Tf ${rgb} rg 1 0 0 1 ${x.toFixed(1)} ${yPos.toFixed(1)} Tm (${escapePdfText(text)}) Tj ET`
      );
    };
    const drawLine = (x1: number, y1: number, x2: number, y2: number, rgb = '0.7 0.75 0.8', width = 0.75) => {
      ops.push(`${width} w ${rgb} RG ${x1.toFixed(1)} ${y1.toFixed(1)} m ${x2.toFixed(1)} ${y2.toFixed(1)} l S`);
    };
    const drawRect = (x: number, yPos: number, w: number, h: number, fillRgb: string) => {
      ops.push(`${fillRgb} rg ${x.toFixed(1)} ${yPos.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f`);
    };

    const lab = receiptData.lab || {};
    const patient = receiptData.patient || {};
    const balance = receiptData.balanceAtIssuance || {};
    const timezone = lab.timezone || 'Asia/Karachi';
    const kindLabel =
      receiptData.kind === 'refund'
        ? 'REFUND RECEIPT'
        : receiptData.kind === 'reversal'
          ? 'PAYMENT REVERSAL RECEIPT'
          : 'PAYMENT RECEIPT';

    // Header banner
    drawRect(LEFT, y - 54, RIGHT - LEFT, 60, '0.05 0.42 0.42');
    drawText(LEFT + 12, y - 14, String(lab.name || 'Laboratory').toUpperCase(), 15, true, '1 1 1');
    if (lab.tagline) drawText(LEFT + 12, y - 28, lab.tagline, 9, false, '0.85 0.95 0.95');
    drawText(
      LEFT + 12,
      y - 42,
      `${lab.address || ''}${lab.city ? `, ${lab.city}` : ''} | Tel: ${lab.phone || ''}`,
      8,
      false,
      '0.85 0.95 0.95'
    );
    y -= 72;

    drawRect(LEFT, y - 18, RIGHT - LEFT, 22, '0.94 0.97 0.97');
    drawText(LEFT + 8, y - 11, kindLabel, 11, true, '0.05 0.35 0.35');
    drawText(RIGHT - 155, y - 11, `Receipt #: ${receiptData.receiptNumber}`, 9, true, '0.05 0.35 0.35');
    y -= 32;

    // Patient / invoice details
    drawRect(LEFT, y - 58, RIGHT - LEFT, 62, '0.97 0.98 0.99');
    drawLine(LEFT, y + 4, RIGHT, y + 4, '0.85 0.88 0.9');
    drawLine(LEFT, y - 58, RIGHT, y - 58, '0.85 0.88 0.9');
    drawText(LEFT + 10, y - 12, `Patient: ${patient.fullName || 'N/A'}`, 10, true);
    drawText(RIGHT - 190, y - 12, `Invoice #: ${receiptData.invoiceNumber || 'N/A'}`, 9, true);
    drawText(
      LEFT + 10,
      y - 28,
      `MRN / ID: ${patient.patientNumber || 'N/A'}   |   Sex: ${patient.gender || 'N/A'}   |   Age: ${patient.age || 'N/A'}`,
      8.5
    );
    drawText(LEFT + 10, y - 44, `Phone: ${patient.phone || 'N/A'}`, 8.5);
    drawText(
      RIGHT - 190,
      y - 44,
      `Date: ${formatInTimezone(receiptData.eventTime, timezone)}`,
      8.5
    );
    y -= 78;

    drawText(LEFT, y, 'TRANSACTION DETAILS', 10, true, '0.05 0.25 0.3');
    y -= 16;
    drawLine(LEFT, y + 6, RIGHT, y + 6, '0.7 0.75 0.8');

    const rows: Array<[string, string]> = [
      ['Transaction', kindLabel.replace(' RECEIPT', '')],
      ['Amount', `${receiptData.currencyCode || ''} ${receiptData.amount || '0.00'}`.trim()],
      ['Payment method', String(receiptData.method || '').replace(/_/g, ' ')],
      ['Reference', receiptData.externalReference || '-'],
      ['Recorded by', receiptData.recordedBy?.fullName || 'Staff'],
      ['Event time', formatInTimezone(receiptData.eventTime, timezone)]
    ];
    if (receiptData.reason) rows.push(['Reason', receiptData.reason]);

    for (const [label, value] of rows) {
      drawText(LEFT + 4, y, label, 9, true, '0.3 0.35 0.4');
      const wrapped = wrapText(value, 62);
      drawText(LEFT + 170, y, wrapped[0] || '-', 9);
      y -= 15;
      if (label === 'Reason') {
        for (const extra of wrapped.slice(1)) {
          drawText(LEFT + 170, y, extra, 9);
          y -= 13;
        }
      }
    }

    y -= 12;
    drawText(LEFT, y, 'BALANCE AT ISSUANCE', 10, true, '0.05 0.25 0.3');
    y -= 16;
    drawRect(LEFT, y - 72, RIGHT - LEFT, 76, '0.97 0.98 0.99');
    drawLine(LEFT, y + 4, RIGHT, y + 4, '0.85 0.88 0.9');
    drawLine(LEFT, y - 72, RIGHT, y - 72, '0.85 0.88 0.9');

    const currency = receiptData.currencyCode || '';
    drawText(LEFT + 12, y - 16, 'Adjusted total', 9, false, '0.35 0.4 0.45');
    drawText(LEFT + 180, y - 16, `${currency} ${balance.adjustedTotal || '0.00'}`.trim(), 9, true);
    drawText(LEFT + 300, y - 16, 'Net paid', 9, false, '0.35 0.4 0.45');
    drawText(LEFT + 420, y - 16, `${currency} ${balance.netPaid || '0.00'}`.trim(), 9, true);

    drawText(LEFT + 12, y - 38, 'Outstanding', 9, false, '0.35 0.4 0.45');
    drawText(LEFT + 180, y - 38, `${currency} ${balance.outstanding || '0.00'}`.trim(), 9, true, '0.72 0.1 0.1');
    drawText(LEFT + 300, y - 38, 'Refund due', 9, false, '0.35 0.4 0.45');
    drawText(LEFT + 420, y - 38, `${currency} ${balance.refundDue || '0.00'}`.trim(), 9, true, '0.05 0.45 0.3');

    drawText(
      LEFT + 12,
      y - 60,
      `Invoice total recorded on ${receiptData.schemaVersion === 1 ? 'an immutable issued invoice' : 'invoice'}.`,
      8,
      false,
      '0.45 0.5 0.55'
    );
    y -= 92;

    if (y > 120) {
      for (const line of wrapText(
        lab.reportFooter || 'This receipt is system generated. Retain it for your records.',
        95
      )) {
        drawText(LEFT, y, line, 8, false, '0.45 0.5 0.55');
        y -= 12;
      }
    }

    // Footer
    ops.push(`0.75 w 0.82 0.85 0.88 RG ${LEFT} 52 m ${RIGHT} 52 l S`);
    ops.push(
      `BT /F1 7.5 Tf 0.4 0.45 0.5 rg 1 0 0 1 ${LEFT} 40 Tm (${escapePdfText(`${lab.name || 'Laboratory'} | Receipt ${receiptData.receiptNumber}`)}) Tj ET`
    );

    // PDF assembly
    const objects: string[] = [];
    const addObj = (body: string): number => {
      objects.push(body);
      return objects.length;
    };
    const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
    const pagesPlaceholderId = addObj('');
    const streamData = ops.join('\n');
    const contentId = addObj(`<< /Length ${Buffer.byteLength(streamData, 'latin1')} >>\nstream\n${streamData}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesPlaceholderId} 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    objects[pagesPlaceholderId - 1] = `<< /Type /Pages /Kids [${pageId} 0 R] /Count 1 >>`;
    const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesPlaceholderId} 0 R >>`);

    const chunks: string[] = ['%PDF-1.4\n'];
    const offsets: number[] = [0];
    let byteOffset = Buffer.byteLength(chunks[0], 'latin1');
    for (let i = 0; i < objects.length; i++) {
      offsets.push(byteOffset);
      const objStr = `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
      chunks.push(objStr);
      byteOffset += Buffer.byteLength(objStr, 'latin1');
    }
    const xrefOffset = byteOffset;
    const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
    for (let i = 1; i <= objects.length; i++) {
      xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
    }
    chunks.push(
      xrefLines.join(''),
      `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
    );
    return Buffer.from(chunks.join(''), 'latin1');
  }
}
