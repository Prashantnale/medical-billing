'use strict';

/**
 * Server-side A4 PDF in the pharma counter-billing reference format
 * (mirrors views/partials/invoice-a4.ejs):
 * 3-column header (shop | title+logo | party), invoice meta strip,
 * 16-column items table (S.No/Qty/Mfr/Pack/Product/Batch/Exp/HSN/MRP/
 * P.T.S/P.T.R/Disc/SGST/CGST/Amount/Net Amount) with a page-filling box,
 * GST class summary (5/12/18/28), payable box, Grand Total, words bar,
 * bank details and authorised signatory.
 */

const PDFDocument = require('pdfkit');
const { formatDateDMY } = require('./pdfHelpers');

const PAGE = { width: 595.28, height: 841.89 }; // A4 points
const MX = 24; // side margin
const CW = PAGE.width - MX * 2; // content width 547.28
const MAXY = PAGE.height - MX; // bottom content limit

// column widths sum exactly to CW (last column takes the remainder)
const COLS = {
  sno: 20, qty: 28, mfr: 34, pack: 36, product: 64, batch: 46, exp: 26,
  hsn: 32, mrp: 34, pts: 36, ptr: 36, disc: 24, sgst: 26, cgst: 26, amt: 36,
};
const NET_W = CW - Object.values(COLS).reduce((a, b) => a + b, 0);
const COL_KEYS = ['sno', 'qty', 'mfr', 'pack', 'product', 'batch', 'exp', 'hsn', 'mrp', 'pts', 'ptr', 'disc', 'sgst', 'cgst', 'amt', 'net'];

// GST classes that always print (extras used on the bill are appended)
const STANDARD_CLASSES = [5, 12, 18, 28];

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

function buildInvoicePdf(bill) {
  const doc = new PDFDocument({ size: 'A4', margin: MX, bufferPages: true });
  const s = bill.seller || {};
  const c = bill.customer || {};
  const sum = bill.summary || {};
  const isIgst = bill.taxSplit === 'igst';

  const money = (v) => {
    const n = Number(v) || 0;
    const [i, d2] = Math.abs(n).toFixed(2).split('.');
    const last3 = i.slice(-3);
    const rest = i.slice(0, -3);
    const grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last3 : last3;
    return (n < 0 ? '-' : '') + grouped + '.' + d2;
  };
  const pct2 = (v) => (Number(v) || 0).toFixed(2);
  const qtyStr = (v) => {
    const n = Number(v) || 0;
    return n % 1 === 0 ? String(n) : String(Math.round(n * 1000) / 1000);
  };

  // GST class rows (standard four always, extra rates appended)
  const classMap = new Map();
  for (const it of bill.items || []) {
    const rate = Number(it.gstRate) || 0;
    const g = classMap.get(rate) || { taxable: 0, discount: 0, sgst: 0, cgst: 0, igst: 0 };
    const base = (Number(it.quantity) || 0) * (Number(it.rate) || 0);
    const disc = it.discountType === 'percent'
      ? (base * (Number(it.discountValue) || 0)) / 100
      : Math.min(Number(it.discountValue) || 0, base);
    g.taxable += Number(it.taxableAmount) || 0;
    g.discount += disc;
    g.sgst += Number(it.sgstAmount) || 0;
    g.cgst += Number(it.cgstAmount) || 0;
    g.igst += Number(it.igstAmount) || 0;
    classMap.set(rate, g);
  }
  const EMPTY_CLASS = { taxable: 0, discount: 0, sgst: 0, cgst: 0, igst: 0 };
  const classRows = STANDARD_CLASSES.map((rate) => ({ rate, ...(classMap.get(rate) || EMPTY_CLASS) }));
  for (const [rate, g] of [...classMap.entries()]
    .filter(([r]) => !STANDARD_CLASSES.includes(r))
    .sort((a, b) => a[0] - b[0])) {
    classRows.push({ rate, ...g });
  }

  const chargesAmt = r2(sum.additionalCharges);
  const roundOffAmt = r2(sum.roundOff);
  const wordsLine = (sum.amountInWords || '')
    .replace(/^Rupees\s+/i, 'Rs. ')
    .replace(/\s+Only$/i, ' only');

  // payable box rows (right side of the totals band)
  const payRows = [];
  payRows.push(['TOTAL', money(sum.totalTaxable), true]);
  payRows.push(['DIS.AMT.', money(sum.totalDiscount)]);
  if (isIgst) {
    payRows.push(['IGST PAYBLE', money(sum.totalIgst)]);
  } else {
    payRows.push(['SGST PAYBLE', money(sum.totalSgst)]);
    payRows.push(['CGST PAYBLE', money(sum.totalCgst)]);
  }
  if (chargesAmt) payRows.push(['OTHER CHGS.', money(chargesAmt)]);
  if (roundOffAmt) payRows.push(['ROUND OFF', money(roundOffAmt)]);
  payRows.push(['CR/DR NOTE', money(0)]);

  // heights of everything below the items table (band + words + footer)
  const CLASS_ROW_H = 11.5;
  const PAY_ROW_H = 11.5;
  const classTableH = CLASS_ROW_H * (classRows.length + 2); // header + rows + TOTAL
  const bandH = Math.max(classTableH, PAY_ROW_H * payRows.length, 48) + 6;
  const wordsH = 30;
  const footerH = 58;
  const BELOW_H = bandH + wordsH + footerH + 12;

  /** Truncate with an ellipsis so a cell never wraps into fragments. */
  const fitText = (value, size, maxWidth, maxLines = 1) => {
    const text = String(value || '');
    if (!text) return '';
    doc.font('Helvetica').fontSize(size);
    if (doc.widthOfString(text) <= maxWidth * maxLines) return text;
    let cut = text;
    while (cut.length > 1 && doc.widthOfString(cut + '…') > maxWidth * maxLines) {
      cut = cut.slice(0, -1);
    }
    return cut + '…';
  };

  const stroke = (x1, y1, x2, y2, w = 0.6) => {
    doc.moveTo(x1, y1).lineTo(x2, y2).lineWidth(w).strokeColor('#000000').stroke();
  };

  let logoBuf = null;
  if (s.logoDataUrl && /^data:image\/(png|jpe?g);base64,/.test(s.logoDataUrl)) {
    try {
      logoBuf = Buffer.from(s.logoDataUrl.split(',')[1], 'base64');
    } catch { logoBuf = null; }
  }

  const drawLogoWatermark = () => {
    if (!logoBuf) return;
    try {
      const wmSize = 190;
      doc.save()
        .opacity(0.08)
        .image(logoBuf, (PAGE.width - wmSize) / 2, (PAGE.height - wmSize) / 2, {
          fit: [wmSize, wmSize],
          align: 'center',
          valign: 'center',
        })
        .restore();
    } catch { /* a broken logo must never break the invoice */ }
  };

  drawLogoWatermark();
  let y = MX;

  /* ================= header band: shop | title+logo | party ================= */
  const HEADER_H = 76;
  const col1W = CW * 0.36;
  const col2W = CW * 0.28;
  const col1X = MX;
  const col2X = MX + col1W;
  const col3X = col2X + col2W;
  const col3W = MX + CW - col3X;

  doc.rect(col1X, y, CW, HEADER_H).lineWidth(0.8).strokeColor('#000000').stroke();
  stroke(col2X, y, col2X, y + HEADER_H, 0.8);
  stroke(col3X, y, col3X, y + HEADER_H, 0.8);

  // shop block
  const shopW = col1W - 12;
  let ty = y + 4;
  doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#000000')
    .text(fitText((s.businessName || '').toUpperCase(), 10.5, shopW), col1X + 6, ty, { width: shopW, lineBreak: false });
  ty = doc.y + 2;
  doc.font('Helvetica').fontSize(6.2);
  const addrLines = (s.addressText || '').split('\n').filter(Boolean).slice(0, 3);
  for (const line of addrLines) {
    doc.text(fitText(line, 6.2, shopW), col1X + 6, ty, { width: shopW, lineBreak: false });
    ty += 8;
  }
  const phones = [s.phone, s.altPhone].filter(Boolean).join(' / ');
  if (phones) {
    doc.font('Helvetica-Bold').fontSize(6.2)
      .text(fitText(`Phone : ${phones}`, 6.2, shopW), col1X + 6, ty, { width: shopW, lineBreak: false });
    ty += 8;
  }
  doc.font('Helvetica').fontSize(6.2);
  if (s.gstin) {
    doc.text(fitText(`GSTIN : ${s.gstin}`, 6.2, shopW), col1X + 6, ty, { width: shopW, lineBreak: false });
    ty += 8;
  }
  if (s.pan) {
    doc.text(fitText(`PAN : ${s.pan}`, 6.2, shopW), col1X + 6, ty, { width: shopW, lineBreak: false });
    ty += 8;
  }
  if (s.drugLicenseNo) {
    doc.text(fitText(`DL No. : ${s.drugLicenseNo}`, 6.2, shopW), col1X + 6, ty, { width: shopW, lineBreak: false });
  }

  // title + logo
  doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#000000')
    .text((bill.invoiceType || 'TAX INVOICE').toUpperCase(), col2X + 4, y + 5, { width: col2W - 8, align: 'center' });
  if (logoBuf) {
    try {
      doc.image(logoBuf, col2X + (col2W - 34) / 2, y + 20, { fit: [34, 34] });
    } catch { /* a broken logo must never break the invoice */ }
  }

  // party block
  const partyW = col3W - 12;
  let py = y + 4;
  const partyLine = (label, value, bold = false) => {
    if (!value) return;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(6.2).fillColor('#000000')
      .text(fitText(`${label}${value}`, 6.2, partyW), col3X + 6, py, { width: partyW, lineBreak: false });
    py += 8;
  };
  doc.font('Helvetica').fontSize(6.2);
  doc.text(fitText(`Party Name : ${(c.name || '').toUpperCase()}`, 6.2, partyW), col3X + 6, py, { width: partyW, lineBreak: false });
  py += 8;
  if (c.address) {
    // soft-wrap the address into up to 3 lines
    doc.font('Helvetica').fontSize(6.2);
    const words = String(c.address).split(/\s+/);
    let line = '';
    for (const w of words) {
      const cand = line ? `${line} ${w}` : w;
      if (doc.widthOfString(cand) > partyW && line) {
        doc.text(line, col3X + 6, py, { lineBreak: false });
        py += 8;
        line = w;
        if (py > y + HEADER_H - 12) { line = `${line} …`; break; }
      } else {
        line = cand;
      }
    }
    if (line) doc.text(fitText(line, 6.2, partyW), col3X + 6, py, { lineBreak: false }), py += 8;
  }
  partyLine('PHONE : ', c.phone);
  partyLine('Doctor : ', c.doctorName);
  partyLine('GST No : ', c.gstin);

  y += HEADER_H + 3;

  /* ================= invoice meta strip ================= */
  const META_H = 21;
  const metaCells = [
    { label: 'Invoice No', value: bill.invoiceNumber, w: CW * 0.14 },
    { label: 'Invoice Date', value: formatDateDMY(new Date(bill.invoiceDate)), w: CW * 0.11 },
    { label: 'Due Date', value: formatDateDMY(new Date(bill.invoiceDate)), w: CW * 0.11 },
    { label: 'Order No.', value: '', w: CW * 0.11 },
    { label: 'Order Date', value: '', w: CW * 0.11 },
    { label: 'B.R./L.R. Date', value: formatDateDMY(new Date(bill.invoiceDate)), w: CW * 0.14 },
    { label: 'Cases', value: '', w: CW * 0.14 },
    { label: 'Transport', value: '', w: 0 }, // remainder
  ];
  doc.rect(MX, y, CW, META_H).lineWidth(0.8).strokeColor('#000000').stroke();
  let mx = MX;
  for (let i = 0; i < metaCells.length; i += 1) {
    const cell = metaCells[i];
    const w = cell.w || (MX + CW - mx);
    if (i > 0) stroke(mx, y, mx, y + META_H);
    doc.font('Helvetica').fontSize(5.8).fillColor('#000000')
      .text(cell.label, mx + 3, y + 2.5, { lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(6.5)
      .text(fitText(cell.value, 6.5, w - 6), mx + 3, y + 11, { lineBreak: false });
    mx += w;
  }
  y += META_H + 3;

  /* ================= items table ================= */
  const HEADER_ROW_H = 17;
  const MIN_ROW_H = 14;

  // pre-computed x positions
  const xs = [MX];
  for (const key of COL_KEYS) {
    const w = key === 'net' ? NET_W : COLS[key];
    xs.push(xs[xs.length - 1] + w);
  }
  const rightEdge = xs[xs.length - 1];

  const drawTableHeader = () => {
    doc.rect(MX, y, CW, HEADER_ROW_H).lineWidth(0.8).strokeColor('#000000').stroke();
    for (let i = 1; i < xs.length - 1; i += 1) stroke(xs[i], y, xs[i], y + HEADER_ROW_H);
    doc.font('Helvetica').fontSize(6.2).fillColor('#000000');
    const labels = ['S.No', 'Qty', 'Mfr', 'Pack', 'Product Name', 'Batch', 'Exp', 'HSN', 'MRP', 'P.T.S', 'P.T.R', 'Disc.', null, null, 'Amount', 'Net Amount'];
    labels.forEach((label, i) => {
      if (!label) return;
      const w = xs[i + 1] - xs[i];
      const align = i === 4 ? 'left' : 'center';
      doc.text(label, xs[i] + 2, y + (HEADER_ROW_H - 6.2 * 1.18) / 2, { width: w - 4, align, lineBreak: false });
    });
    if (isIgst) {
      doc.text('IGST %', xs[12] + 1, y + (HEADER_ROW_H - 6.2 * 1.18) / 2, { width: xs[13] - xs[12] - 2, align: 'center', lineBreak: false });
      doc.text('IGST Amt', xs[13] + 1, y + (HEADER_ROW_H - 6.2 * 1.18) / 2, { width: xs[14] - xs[13] - 2, align: 'center', lineBreak: false });
    } else {
      doc.text('SGST', xs[12] + 1, y + (HEADER_ROW_H - 6.2 * 1.18) / 2, { width: xs[13] - xs[12] - 2, align: 'center', lineBreak: false });
      doc.text('CGST', xs[13] + 1, y + (HEADER_ROW_H - 6.2 * 1.18) / 2, { width: xs[14] - xs[13] - 2, align: 'center', lineBreak: false });
    }
    y += HEADER_ROW_H;
  };

  drawTableHeader();

  const drawItemRow = (it, idx) => {
    doc.font('Helvetica').fontSize(6.2).fillColor('#000000');
    // wrap-aware row height (product / mfr / pack columns can take 2 lines)
    const prodW = COLS.product - 6;
    const prodLines = Math.max(1, doc.heightOfString(String(it.productName || ''), { width: prodW }) / (6.2 * 1.18));
    const rowH = Math.max(MIN_ROW_H, Math.min(2, Math.ceil(prodLines)) * 6.2 * 1.18 + 6);
    const prodText = fitText(it.productName, 6.2, prodW, 2);

    doc.rect(MX, y, CW, rowH).lineWidth(0.6).strokeColor('#000000').stroke();
    for (let i = 1; i < xs.length - 1; i += 1) stroke(xs[i], y, xs[i], y + rowH);

    const cy = y + (rowH - 6.2 * 1.18) / 2;
    const cell = (col, text, { align = 'center', size = 6.2, font = 'Helvetica' } = {}) => {
      const w = xs[col + 1] - xs[col];
      doc.font(font).fontSize(size).fillColor('#000000')
        .text(String(text ?? ''), xs[col] + 2, cy, { width: w - 4, align, lineBreak: false });
    };

    cell(0, idx + 1);
    cell(1, qtyStr(it.quantity));
    cell(2, fitText(it.manufacturer, 6.2, COLS.mfr - 6, 2));
    cell(3, fitText(String(it.packing || '').trim() || `1 ${(it.unit || '').trim()}`, 6.2, COLS.pack - 6, 2));
    cell(4, prodText, { align: 'left' });
    cell(5, fitText(it.batchNumber, 6.2, COLS.batch - 5));
    cell(6, it.expiryDate);
    cell(7, it.hsnCode);
    cell(8, it.mrp ? money(it.mrp) : '', { align: 'right' });
    cell(9, money(it.rate), { align: 'right' }); // P.T.S
    cell(10, money(Number(it.ptr) > 0 ? it.ptr : it.rate), { align: 'right' }); // P.T.R
    cell(11, money(it.discountValue || 0));
    if (isIgst) {
      cell(12, pct2(it.gstRate), { align: 'right' });
      cell(13, money(it.igstAmount), { align: 'right' });
    } else {
      cell(12, pct2(Number(it.gstRate || 0) / 2), { align: 'right' });
      cell(13, pct2(Number(it.gstRate || 0) / 2), { align: 'right' });
    }
    cell(14, money(it.taxableAmount), { align: 'right' });
    cell(15, money(it.lineTotal), { align: 'right' });

    y += rowH;
  };

  (bill.items || []).forEach((it, idx) => {
    if (y + MIN_ROW_H > MAXY) {
      doc.addPage();
      drawLogoWatermark();
      y = MX;
      drawTableHeader();
    }
    drawItemRow(it, idx);
  });

  /* ================= page-filling items box ================= */
  const availForFiller = MAXY - BELOW_H - y;
  if (availForFiller > 12) {
    doc.rect(MX, y, CW, availForFiller).lineWidth(0.6).strokeColor('#000000').stroke();
    y += availForFiller;
  }

  /* ================= totals band ================= */
  const CLASS_W = CW * 0.54;
  const COUNTS_W = CW * 0.17;
  const PAY_W = CW - CLASS_W - COUNTS_W;
  const classCols = [0, 60, 102, 138, 182, 218, 254, CLASS_W]; // CLASS|TOTAL|SCHEME|DISCOUNT|SGST|CGST|TOTAL GST

  // move to a fresh page if the whole band + words + footer cannot fit
  if (y + BELOW_H > MAXY) {
    doc.addPage();
    drawLogoWatermark();
    y = MX;
  }

  doc.rect(MX, y, CW, bandH).lineWidth(0.8).strokeColor('#000000').stroke();
  stroke(MX + CLASS_W, y, MX + CLASS_W, y + bandH, 0.8);
  stroke(MX + CLASS_W + COUNTS_W, y, MX + CLASS_W + COUNTS_W, y + bandH, 0.8);

  // --- GST class summary table ---
  let cy2 = y + 2;
  doc.font('Helvetica-Bold').fontSize(6.2).fillColor('#000000');
  const classHeader = ['CLASS', 'TOTAL', 'SCHEME', 'DISCOUNT', isIgst ? 'IGST' : 'SGST', isIgst ? '' : 'CGST', 'TOTAL GST'];
  classHeader.forEach((label, i) => {
    if (label === '') return;
    const x1 = MX + classCols[i];
    const x2 = MX + classCols[i + 1];
    if (isIgst && i === 4) {
      doc.text(label, x1 + 2, cy2 + 3, { width: MX + classCols[6] - x1 - 4, align: 'center', lineBreak: false });
    } else {
      doc.text(label, x1 + 2, cy2 + 3, { width: x2 - x1 - 4, align: i === 0 ? 'left' : 'center', lineBreak: false });
    }
  });
  cy2 += CLASS_ROW_H;
  stroke(MX + 2, cy2 - 3, MX + CLASS_W - 2, cy2 - 3, 0.6);

  const drawClassRow = (g, { bold = false } = {}) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(6.2).fillColor('#000000');
    const vals = [
      bold ? 'TOTAL' : `GST ${pct2(g.rate)}%`,
      money(bold ? sum.totalTaxable : g.taxable),
      money(0),
      money(bold ? sum.totalDiscount : g.discount),
      isIgst ? money(bold ? sum.totalIgst : g.igst) : money(bold ? sum.totalSgst : g.sgst),
      isIgst ? '' : money(bold ? sum.totalCgst : g.cgst),
      bold ? money(sum.totalTax) : money(isIgst ? g.igst : r2(g.sgst + g.cgst)),
    ];
    vals.forEach((v, i) => {
      if (isIgst && i === 5) return;
      const x1 = MX + classCols[i];
      const x2 = MX + classCols[i + 1];
      const align = i === 0 ? 'left' : 'center';
      const w = (isIgst && i === 4) ? MX + classCols[6] - x1 : x2 - x1;
      doc.text(v, x1 + 2, cy2 + 2.5, { width: w - 4, align, lineBreak: false });
      if (!(isIgst && i === 4)) stroke(x1, y + 2, x1, y + bandH - 2, 0.4);
    });
    stroke(MX + classCols[6], y + 2, MX + classCols[6], y + bandH - 2, 0.4);
    cy2 += CLASS_ROW_H;
  };

  classRows.forEach((g) => drawClassRow(g));
  drawClassRow(null, { bold: true });

  // --- counts (middle) ---
  doc.font('Helvetica').fontSize(6.8).fillColor('#000000');
  doc.text(`Total Items :- ${(bill.items || []).length}`, MX + CLASS_W + 6, y + 8, { lineBreak: false });
  doc.text(`Total Qty   :- ${qtyStr(sum.totalQuantity)}`, MX + CLASS_W + 6, y + 20, { lineBreak: false });

  // --- payable box (right) ---
  const payX = MX + CLASS_W + COUNTS_W;
  let py2 = y + 2;
  for (const [label, value, bold] of payRows) {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(6.8).fillColor('#000000');
    doc.text(label, payX + 5, py2 + 2.5, { lineBreak: false });
    doc.text(value, payX + PAY_W - 62, py2 + 2.5, { width: 57, align: 'right', lineBreak: false });
    py2 += PAY_ROW_H;
    if (py2 < y + bandH - 4) stroke(payX, py2 - 2, MX + CW, py2 - 2, 0.4);
  }

  y += bandH + 4;

  /* ================= words + Grand Total ================= */
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#000000')
    .text(fitText(wordsLine, 7.5, CW * 0.5), MX + 4, y + 4, { lineBreak: false });
  if (bill.notes) {
    doc.font('Helvetica').fontSize(6)
      .text(fitText(`Note : ${bill.notes}`, 6, CW * 0.5), MX + 4, y + 16, { lineBreak: false });
  }
  const gtW = CW * 0.34;
  const gtH = 22;
  const gtX = MX + CW - gtW;
  doc.save()
    .rect(gtX, y, gtW, gtH)
    .fillAndStroke('#e5e7eb', '#9ca3af')
    .restore();
  doc.fillColor('#374151').font('Helvetica-Bold').fontSize(9)
    .text('Grand Total', gtX + 10, y + (gtH - 9 * 1.18) / 2, { lineBreak: false });
  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(11)
    .text(money(sum.netAmount), gtX + gtW - 105, y + (gtH - 11 * 1.18) / 2, { width: 95, align: 'right', lineBreak: false });
  y += wordsH + 4;

  /* ================= footer: bank | signatory ================= */
  doc.font('Helvetica-Bold').fontSize(7).fillColor('#000000')
    .text('Bank Details', MX + 4, y + 2, { lineBreak: false });
  let by = y + 12;
  if (s.bankName || s.bankAccountNo || s.bankIfsc || s.bankBranch) {
    doc.font('Helvetica').fontSize(6.5);
    doc.text(`Bank Name : ${s.bankName || ''}`, MX + 4, by, { lineBreak: false });
    doc.text(`A/C No : ${s.bankAccountNo || ''}`, MX + 4 + CW * 0.3, by, { lineBreak: false });
    doc.text(`IFSC CODE : ${s.bankIfsc || ''}`, MX + 4, by + 10, { lineBreak: false });
    doc.text(`Branch : ${s.bankBranch || ''}`, MX + 4 + CW * 0.3, by + 10, { lineBreak: false });
    by += 22;
  }
  doc.font('Helvetica').fontSize(5.5).fillColor('#444444')
    .text(fitText(bill.termsText || '', 5.5, CW * 0.58, 2), MX + 4, by + 2, { width: CW * 0.58, lineBreak: false });

  const sigX = MX + CW * 0.62;
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#000000')
    .text(`FOR ${(s.businessName || '').toUpperCase()}`, sigX, y + 2, { width: MX + CW - sigX, align: 'center', lineBreak: false });
  stroke(sigX + 40, y + footerH - 10, MX + CW - 40, y + footerH - 10, 0.8);
  doc.font('Helvetica-Bold').fontSize(7).fillColor('#000000')
    .text('Authorised Signatory', sigX, y + footerH - 8, { width: MX + CW - sigX, align: 'center', lineBreak: false });

  // cancelled watermark
  if (bill.status === 'cancelled') {
    doc.save().rotate(-Math.PI / 8, { origin: [PAGE.width / 2, PAGE.height / 2] })
      .fontSize(52).fillOpacity(0.12).fillColor('#dc2626')
      .text('CANCELLED', PAGE.width / 2 - 220, PAGE.height / 2 - 26, { width: 440, align: 'center', lineBreak: false })
      .restore();
  }

  doc.end();
  return doc;
}

module.exports = { buildInvoicePdf };
