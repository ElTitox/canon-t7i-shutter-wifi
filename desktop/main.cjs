const { app, BrowserWindow, ipcMain, shell } = require('electron');
const { join } = require('node:path');
const { isIPv4 } = require('node:net');
const { inspectCamera, loadClientId } = require('../t7i-wifi.cjs');
const { formatCameraReport } = require('../camera-report.cjs');
const { saveCameraReport, savePdfReport } = require('../save-report.cjs');
const { discoverCameras } = require('../canon-discovery.cjs');
const { readHistory, recordCheck, withChanges } = require('./history.cjs');
const { createReportDocument, renderPdf } = require('./pdf-report.cjs');

let report;
let checkedAt;
let busy = false;
let discovery;
let lastSavedPath;
const historyPath = () => join(app.getPath('userData'), 'camera-history.json');

ipcMain.handle('camera:history', async () => withChanges(await readHistory(historyPath())));

ipcMain.handle('camera:discover', () => {
  if (!discovery) discovery = discoverCameras().finally(() => { discovery = undefined; });
  return discovery;
});

ipcMain.handle('camera:inspect', async (event, host) => {
  if (!isIPv4(host)) throw new Error('Enter a valid camera IPv4 address.');
  if (busy) throw new Error('A camera check is already running.');
  busy = true;
  report = undefined;
  const channels = [];
  try {
    const clientId = loadClientId(join(app.getPath('userData'), '.ptpip-client-id'));
    report = await inspectCamera(host, clientId, channels, {
      onPairing: () => event.sender.send('camera:pairing'),
    });
    checkedAt = new Date();
    let recorded;
    let historyError;
    try {
      recorded = await recordCheck(historyPath(), report, checkedAt);
    } catch {
      historyError = 'The camera check succeeded, but local history could not be saved.';
    }
    return { report, checkedAt: checkedAt.toISOString(), ...recorded, historyError };
  } finally {
    for (const channel of channels) channel.destroy();
    busy = false;
  }
});

ipcMain.handle('camera:save', async () => {
  if (!report) throw new Error('Check a camera before exporting.');
  lastSavedPath = await saveCameraReport(formatCameraReport(report, checkedAt), { date: checkedAt });
  return lastSavedPath;
});
ipcMain.handle('camera:save-pdf', async (_event, includeOwner) => {
  if (!report) throw new Error('Check a camera before exporting.');
  const date = checkedAt;
  const document = createReportDocument(report, date, { includeOwner: includeOwner === true });
  const pdf = await renderPdf(document);
  const result = await savePdfReport(pdf, { date });
  lastSavedPath = result.path;
  return result;
});
ipcMain.handle('camera:show-file', () => { if (lastSavedPath) shell.showItemInFolder(lastSavedPath); });
ipcMain.handle('project:open', () => shell.openExternal('https://github.com/ElTitox/canon-t7i-shutter-wifi'));

let window;
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
app.on('second-instance', () => {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.focus();
});

if (primaryInstance) app.whenReady().then(() => {
  window = new BrowserWindow({
    width: 1260, height: 850, minWidth: 760, minHeight: 600,
    title: 'Canon T7i Shutter Wi-Fi',
    autoHideMenuBar: true,
    backgroundColor: '#171b22',
    webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.loadFile(join(__dirname, 'index.html'));
});
app.on('window-all-closed', () => app.quit());
