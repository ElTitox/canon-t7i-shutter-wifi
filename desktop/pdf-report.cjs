const { createHash } = require('node:crypto');
const { cameraReportData } = require('../camera-report.cjs');

const escape = value => String(value).replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

function createReportDocument(report, checkedAt, { includeOwner = false } = {}) {
  const data = cameraReportData(report);
  const sections = data.sections.map(section => ({
    title: section.title,
    fields: section.fields
      .filter(([label]) => includeOwner || !['Owner name', 'Nickname'].includes(label))
      .map(([label, value]) => [label, String(value ?? 'Not reported')]),
  }));
  const payload = {
    version: 1,
    model: data.model,
    shutterCount: report.shutterCount,
    checkedAt: checkedAt.toISOString(),
    connection: 'Wi-Fi (PTP/IP)',
    sections,
    detailsComplete: !report.detailsError,
  };
  const fingerprint = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  const checkedLocal = new Intl.DateTimeFormat('en-US', {
    dateStyle: 'long', timeStyle: 'medium',
  }).format(checkedAt);
  const renderSection = (section, className = '') => `
    <section class="report-section ${className}">
      <h2>${escape(section.title)}</h2>
      <dl>${section.fields.map(([label, value]) => `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>
    </section>`;

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Camera inspection report</title>
<style>
  @page { size: A4 portrait; margin: 16mm 16mm 14mm; }
  * { box-sizing: border-box; }
  html { background: white; color: #1b2635; font-family: "Segoe UI", Arial, sans-serif; font-size: 10pt; line-height: 1.35; }
  body { margin: 0; }
  header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #cdd9e5; padding-bottom: 13px; margin-bottom: 24px; }
  .brand { font-size: 16pt; font-weight: 700; color: #17344f; letter-spacing: -.4px; }
  .brand-mark { display: inline-block; width: 16px; height: 16px; vertical-align: -1px; border: 3px double #246a9d; border-radius: 50%; margin-right: 8px; }
  .connection { color: #506479; font-size: 9pt; }
  h1 { font-size: 23pt; line-height: 1.15; margin: 0 0 5px; letter-spacing: -.6px; }
  .model { font-size: 13pt; color: #47617a; margin-bottom: 18px; font-weight: 600; overflow-wrap: anywhere; }
  .hero { display: grid; grid-template-columns: 1.15fr 1fr; gap: 18px; align-items: center; padding: 18px 20px; border: 1px solid #c5d9eb; border-left: 5px solid #2d6c9f; background: #edf5fb; margin-bottom: 20px; break-inside: avoid; border-radius: 4px; }
  .hero-label { color: #375673; font-weight: 600; font-size: 10pt; }
  .number { font-size: 40pt; font-weight: 700; color: #17344f; line-height: 1.1; letter-spacing: -1.5px; font-variant-numeric: tabular-nums; margin-top: 4px; }
  .hero-meta { padding-left: 16px; border-left: 1px solid #bdd0e1; }
  .hero-meta div { color: #506479; font-size: 8.5pt; margin-bottom: 4px; }
  .hero-meta strong { font-size: 11pt; display: block; }
  .utc { margin-top: 5px; font-size: 8pt !important; overflow-wrap: anywhere; }
  .report-section { margin: 0 0 17px; break-inside: avoid; min-width: 0; }
  h2 { font-size: 12pt; margin: 0 0 7px; color: #17344f; padding-bottom: 6px; border-bottom: 2px solid #2d6c9f; }
  dl { margin: 0; }
  dl div { padding: 6px 0; border-bottom: 1px solid #e0e7ee; display: grid; grid-template-columns: 1fr 1.22fr; gap: 10px; align-items: start; }
  dl div:last-child { border-bottom: 0; }
  dt { color: #566b7e; font-size: 8.5pt; }
  dd { margin: 0; font-size: 9pt; font-weight: 500; text-align: right; overflow-wrap: anywhere; }
  .body-fields dl { display: grid; grid-template-columns: 1fr 1fr; column-gap: 20px; }
  .body-fields dl div { display: block; }
  .body-fields dd { text-align: left; margin-top: 3px; }
  .columns { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
  .verification { padding: 12px 14px; background: #f2f5f8; border: 1px solid #d6e0e9; border-radius: 4px; break-inside: avoid; margin-top: 5px; }
  .verification strong { display: block; font-size: 9pt; color: #17344f; margin-bottom: 4px; }
  .fingerprint { font: 8.4pt Consolas, monospace; overflow-wrap: anywhere; color: #263f57; }
  .verification p { font-size: 8pt; color: #546679; margin: 5px 0 0; }
  .notice { font-size: 9pt; color: #7b4b13; background: #fff3db; padding: 8px 10px; margin-bottom: 12px; border-left: 3px solid #ba7d23; }
  footer { margin-top: 15px; border-top: 1px solid #cdd9e5; padding-top: 7px; display: flex; justify-content: space-between; gap: 12px; color: #697b8d; font-size: 8pt; }
</style></head><body>
  <header><div class="brand"><span class="brand-mark"></span>Shutter Wi-Fi</div><span class="connection">Camera inspection / Wi-Fi (PTP/IP)</span></header>
  <h1>Camera inspection report</h1>
  <div class="model">${escape(data.model)}</div>
  <div class="hero"><div><div class="hero-label">Reported shutter count</div><div class="number">${escape(data.shutterCount)}</div></div><div class="hero-meta"><div>Date checked</div><strong>${escape(checkedLocal)}</strong><div class="utc">${escape(payload.checkedAt)} (UTC)</div></div></div>
  ${report.detailsError ? '<div class="notice">Some camera details were unavailable during this check.</div>' : ''}
  ${renderSection(sections[0], 'body-fields')}
  <div class="columns">${sections.slice(1).map(section => renderSection(section)).join('')}</div>
  <div class="verification"><strong>Report data fingerprint (SHA-256)</strong><div class="fingerprint">${fingerprint}</div><p>The accompanying .sha256 file contains the checksum of the exported PDF. These hashes identify the report data and file contents. The shutter count reflects the camera's reading at the time of the check.</p></div>
  <footer><span>Generated by Shutter Wi-Fi</span><span>github.com/ElTitox/canon-t7i-shutter-wifi</span></footer>
</body></html>`;
  return { html, fingerprint, payload };
}

async function renderPdf(document) {
  const { BrowserWindow } = require('electron');
  const printWindow = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, javascript: false },
  });
  try {
    await printWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(document.html));
    return await printWindow.webContents.printToPDF({
      pageSize: 'A4', printBackground: true, preferCSSPageSize: true, generateTaggedPDF: true,
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
    });
  } finally {
    if (!printWindow.isDestroyed()) printWindow.destroy();
  }
}

module.exports = { createReportDocument, renderPdf };
