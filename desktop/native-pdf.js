async function createNativePdf(data, libraries = undefined) {
  const { PDFDocument, rgb } = libraries?.pdfLib ?? window.PDFLib;
  const fontkit = libraries?.fontkit ?? window.fontkit;
  const loadFont = libraries?.loadFont ?? (async filename => new Uint8Array(await (await fetch(filename)).arrayBuffer()));
  const report = data.document;
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const regular = await pdf.embedFont(await loadFont('report-regular.woff'), { subset: true });
  const bold = await pdf.embedFont(await loadFont('report-bold.woff'), { subset: true });
  pdf.setTitle('Camera inspection report');
  pdf.setProducer('Shutter Wi-Fi');
  const [pageWidth, pageHeight] = [595.28, 841.89];
  const margin = 44;
  const width = pageWidth - 2 * margin;
  const navy = rgb(.09, .20, .31);
  const color = rgb(.12, .17, .23);
  const muted = rgb(.32, .40, .48);
  const blue = rgb(.16, .40, .62);
  const line = rgb(.81, .86, .90);
  const light = rgb(.94, .96, .98);
  const formatDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeStyle: 'medium' });
  const count = new Intl.NumberFormat('en-US').format(report.shutterCount);
  let page = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  function write(text, x, top, size, font = regular, ink = color) {
    page.drawText(String(text), { x, y: top - size, size, font, color: ink });
  }
  function rule(x, top, length, ink = line, thickness = .6) {
    page.drawLine({ start: { x, y: top }, end: { x: x + length, y: top }, thickness, color: ink });
  }
  function rect(x, top, w, height, fill, stroke = line) {
    page.drawRectangle({ x, y: top - height, width: w, height, color: fill, borderColor: stroke, borderWidth: .7 });
  }
  function wrap(text, font, size, limit) {
    const lines = [];
    let current = '';
    for (const word of String(text).split(/\s+/u)) {
      const candidate = current ? current + ' ' + word : word;
      if (font.widthOfTextAtSize(candidate, size) <= limit) { current = candidate; continue; }
      if (current) { lines.push(current); current = ''; }
      for (const character of word) {
        if (current && font.widthOfTextAtSize(current + character, size) > limit) { lines.push(current); current = ''; }
        current += character;
      }
    }
    if (current || !lines.length) lines.push(current);
    return lines;
  }
  function multiline(lines, x, top, size, font, ink, leading = 1.35) {
    lines.forEach((lineText, index) => write(lineText, x, top - size * leading * index, size, font, ink));
    return top - lines.length * size * leading;
  }
  function nextPageIfNeeded(height) {
    if (y - height >= margin) return;
    page = pdf.addPage([pageWidth, pageHeight]);
    y = pageHeight - margin;
    write('Shutter Wi-Fi | Camera inspection report', margin, y, 12, bold, navy);
    y -= 22;
  }
  function fieldHeight(label, value, columnWidth) {
    const labelWidth = columnWidth * .38 - 6;
    const valueWidth = columnWidth - labelWidth - 10;
    return Math.max(wrap(label, regular, 8, labelWidth).length * 10.8, wrap(value, regular, 8.7, valueWidth).length * 11.75) + 10;
  }
  function field(label, value, x, top, columnWidth) {
    const labelWidth = columnWidth * .38 - 6;
    multiline(wrap(label, regular, 8, labelWidth), x, top - 3, 8, regular, muted);
    const valueWidth = columnWidth - labelWidth - 10;
    const valueLines = wrap(value, regular, 8.7, valueWidth);
    valueLines.forEach((valueLine, index) => write(valueLine,
      x + columnWidth - regular.widthOfTextAtSize(valueLine, 8.7), top - 3 - index * 11.75, 8.7));
    const height = fieldHeight(label, value, columnWidth);
    rule(x, top - height, columnWidth);
    return top - height;
  }
  function sectionHeading(title, x, top, columnWidth) {
    write(title, x, top, 12, bold, navy);
    rule(x, top - 17, columnWidth, blue, 1.25);
    return top - 21;
  }
  function sectionHeight(section, columnWidth) {
    return 21 + section.fields.reduce((height, item) => height + fieldHeight(...item, columnWidth), 0);
  }
  function section(section, x, top, columnWidth) {
    let cursor = sectionHeading(section.title, x, top, columnWidth);
    for (const [label, value] of section.fields) cursor = field(label, value, x, cursor, columnWidth);
    return cursor;
  }

  write('Shutter Wi-Fi', margin, y, 16, bold, navy);
  const connection = 'Camera inspection / Wi-Fi (PTP/IP)';
  write(connection, pageWidth - margin - regular.widthOfTextAtSize(connection, 8), y - 3, 8, regular, muted);
  y -= 27;
  rule(margin, y, width);
  y -= 22;
  write('Camera inspection report', margin, y, 23, bold, navy);
  y -= 32;
  y = multiline(wrap(report.model, regular, 13, width), margin, y, 13, regular, muted) - 15;

  rect(margin, y, width, 94, light);
  page.drawRectangle({ x: margin, y: y - 94, width: 4, height: 94, color: blue });
  write('Reported shutter count', margin + 15, y - 13, 10, bold, muted);
  write(count, margin + 15, y - 37, 38, bold, navy);
  const dateX = margin + width * .55;
  write('Date checked', dateX, y - 15, 9, regular, muted);
  multiline(wrap(formatDate.format(new Date(report.checkedAt)), bold, 10, pageWidth - margin - dateX - 10), dateX, y - 29, 10, bold, navy);
  multiline(wrap(new Date(report.checkedAt).toISOString() + ' (UTC)', regular, 7.5, pageWidth - margin - dateX - 10), dateX, y - 66, 7.5, regular, muted);
  y -= 111;
  if (!report.detailsComplete) {
    write('Some camera details were unavailable during this check.', margin, y, 9, regular, muted);
    y -= 18;
  }

  const body = report.sections[0];
  const gap = 18;
  const half = (width - gap) / 2;
  const bodyRows = Math.ceil(body.fields.length / 2);
  nextPageIfNeeded(21 + bodyRows * 36);
  y = sectionHeading(body.title, margin, y, width);
  for (let index = 0; index < body.fields.length; index += 2) {
    const pair = body.fields.slice(index, index + 2);
    const heights = pair.map(([label, value], i) => {
      const x = margin + i * (half + gap);
      write(label, x, y, 8, regular, muted);
      return y - multiline(wrap(value, regular, 9.1, half), x, y - 13, 9.1, regular, color) + 5;
    });
    y -= Math.max(...heights);
    rule(margin, y, width);
    y -= 4;
  }
  y -= 13;
  const remaining = report.sections.slice(1);
  const height = Math.max(...remaining.map(group => sectionHeight(group, half)));
  if (y - height < margin) {
    for (const group of remaining) {
      nextPageIfNeeded(sectionHeight(group, width));
      y = section(group, margin, y, width) - 15;
    }
  } else {
    y = Math.min(...remaining.map((group, i) => section(group, margin + i * (half + gap), y, half))) - 16;
  }
  nextPageIfNeeded(85);
  rect(margin, y, width, 66, light);
  write('Report data fingerprint (SHA-256)', margin + 10, y - 8, 9, bold, navy);
  write(data.fingerprint, margin + 10, y - 23, 8, regular, navy);
  multiline(wrap('The accompanying .sha256 file contains the checksum of the exported PDF. The shutter count reflects the camera reading at the time of the check.', regular, 8, width - 20), margin + 10, y - 37, 8, regular, muted);
  y -= 81;
  rule(margin, y, width);
  write('Generated by Shutter Wi-Fi', margin, y - 7, 8, regular, muted);
  write('github.com/ElTitox/canon-t7i-shutter-wifi', margin + width - regular.widthOfTextAtSize('github.com/ElTitox/canon-t7i-shutter-wifi', 8), y - 7, 8, regular, muted);
  return pdf.save();
}

if (typeof module !== 'undefined') module.exports = { createNativePdf };
else window.createNativePdf = createNativePdf;
