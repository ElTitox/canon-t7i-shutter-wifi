const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { mkdir, open, unlink } = require('node:fs/promises');
const { homedir } = require('node:os');
const { isAbsolute, join } = require('node:path');
const { createInterface } = require('node:readline');
const { promisify } = require('node:util');

const run = promisify(execFile);

async function downloadsDirectory() {
  if (process.platform === 'win32') {
    // Look up the Windows Downloads known folder in case it was relocated.
    const lookup = String.raw`
      [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
      $folder = Get-ItemPropertyValue -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders' -Name '{374DE290-123F-4565-9164-39C4925E467B}' -ErrorAction Stop
      [Environment]::ExpandEnvironmentVariables($folder)
    `;
    try {
      const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', lookup], {
        windowsHide: true,
        timeout: 4000,
      });
      const directory = stdout.trim();
      if (isAbsolute(directory)) return directory;
    } catch {
      // Windows can use the default folder without a per-user override.
    }
  }
  return join(homedir(), 'Downloads');
}

function confirmSave(input = process.stdin, output = process.stdout) {
  return new Promise((resolve, reject) => {
    const terminal = createInterface({ input, output });
    function onAnswer(line) {
      const answer = line.trim().toLowerCase();
      if (answer === 'y' || answer === 'n') {
        resolve(answer === 'y');
        terminal.close();
      } else {
        terminal.prompt();
      }
    }
    terminal.once('error', error => {
      reject(error);
      terminal.close();
    });
    terminal.once('close', () => {
      terminal.removeListener('line', onAnswer);
      resolve(false);
    });
    terminal.on('line', onAnswer);
    terminal.setPrompt('Save this report to Downloads? [Y/N] ');
    terminal.prompt();
  });
}

function reportTimestamp(date) {
  const pad = value => String(value).padStart(2, '0');
  const day = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join('');
  return `${day}_${time}`;
}

async function saveReportFiles(files, { directory, date = new Date() } = {}) {
  const downloads = directory ?? await downloadsDirectory();
  await mkdir(downloads, { recursive: true });
  const stem = `t7i-report-${reportTimestamp(date)}`;
  for (let copy = 1; ; copy++) {
    const name = copy === 1 ? stem : `${stem}-${copy}`;
    const opened = [];
    try {
      for (const item of files) {
        const path = join(downloads, `${name}.${item.extension}`);
        const handle = await open(path, 'wx', 0o600);
        opened.push({ path, handle, content: item.content });
      }
    } catch (error) {
      for (const file of opened) {
        await file.handle.close().catch(() => {});
        await unlink(file.path).catch(() => {});
      }
      if (error.code === 'EEXIST') continue;
      throw error;
    }
    try {
      for (const file of opened) await file.handle.writeFile(file.content);
      for (const file of opened) await file.handle.close();
    } catch (error) {
      for (const file of opened) {
        await file.handle.close().catch(() => {});
        await unlink(file.path).catch(() => {});
      }
      throw error;
    }
    return opened.map(file => file.path);
  }
}

async function saveCameraReport(report, options) {
  const [path] = await saveReportFiles([{ extension: 'txt', content: `${report}\n` }], options);
  return path;
}

async function savePdfReport(pdf, options) {
  if (!Buffer.isBuffer(pdf) || pdf.subarray(0, 5).toString() !== '%PDF-') throw new Error('Invalid PDF data');
  const checksum = createHash('sha256').update(pdf).digest('hex');
  const [path, checksumPath] = await saveReportFiles([
    { extension: 'pdf', content: pdf },
    { extension: 'pdf.sha256', content: `${checksum}\n` },
  ], options);
  return { path, checksumPath, checksum };
}

module.exports = { confirmSave, downloadsDirectory, saveCameraReport, savePdfReport };
