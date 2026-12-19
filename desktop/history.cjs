const { createHash, randomUUID } = require('node:crypto');
const { readFile, writeFile, rename, unlink } = require('node:fs/promises');

function clean(value) {
  return typeof value === 'string' ? value.replace(/[\x00-\x1f]/g, '').trim() : '';
}

function createEntry(report, checkedAt) {
  const serial = clean(report.serial);
  return {
    id: randomUUID(),
    cameraKey: serial ? createHash('sha256').update(serial).digest('hex') : null,
    model: clean(report.model) || 'Canon EOS camera',
    checkedAt: checkedAt.toISOString(),
    shutterCount: report.shutterCount,
  };
}

function validEntry(entry) {
  return entry && typeof entry.id === 'string' &&
    (entry.cameraKey === null || /^[a-f0-9]{64}$/.test(entry.cameraKey)) &&
    typeof entry.model === 'string' && Number.isFinite(Date.parse(entry.checkedAt)) &&
    Number.isSafeInteger(entry.shutterCount) && entry.shutterCount >= 0;
}

async function readHistory(path) {
  let source;
  try {
    source = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const document = JSON.parse(source);
  if (document.version !== 1 || !Array.isArray(document.entries) || !document.entries.every(validEntry)) {
    throw new Error('The local camera history has an unsupported format.');
  }
  return document.entries;
}

function withChanges(entries) {
  const previous = new Map();
  const ordered = [...entries].sort((a, b) => a.checkedAt.localeCompare(b.checkedAt));
  return ordered.map(entry => {
    const last = entry.cameraKey ? previous.get(entry.cameraKey) : undefined;
    if (entry.cameraKey) previous.set(entry.cameraKey, entry);
    return { ...entry, change: last ? entry.shutterCount - last.shutterCount : null };
  }).reverse();
}

async function recordCheck(path, report, checkedAt) {
  const entries = await readHistory(path);
  const entry = createEntry(report, checkedAt);
  if (!validEntry(entry)) throw new Error('The camera check could not be recorded.');
  entries.push(entry);
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify({ version: 1, entries }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
  const history = withChanges(entries);
  return { entry: history.find(item => item.id === entry.id), history };
}

module.exports = { readHistory, recordCheck, withChanges };
