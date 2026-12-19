const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { readHistory, recordCheck, withChanges } = require('./history.cjs');

test('records successful checks on disk and computes changes only for known matching camera bodies', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'shutter-history-'));
  const path = join(directory, 'history.json');
  const report = { model: 'Canon EOS Rebel T7i', serial: 'camera-serial-a', owner: 'owner-name', ip: '192.0.2.22' };
  try {
    assert.deepEqual(await readHistory(path), []);
    const first = await recordCheck(path, { ...report, shutterCount: 100 }, new Date('2025-01-01T12:00:00Z'));
    assert.equal(first.entry.change, null);
    const other = await recordCheck(path, { ...report, serial: 'camera-serial-b', shutterCount: 8 }, new Date('2025-01-02T12:00:00Z'));
    assert.equal(other.entry.change, null);
    const later = await recordCheck(path, { ...report, shutterCount: 104 }, new Date('2025-01-03T12:00:00Z'));
    assert.equal(later.entry.change, 4);
    const lower = await recordCheck(path, { ...report, shutterCount: 103 }, new Date('2025-01-04T12:00:00Z'));
    assert.equal(lower.entry.change, -1);
    const unidentified = await recordCheck(path, { ...report, serial: undefined, shutterCount: 99 }, new Date('2025-01-05T12:00:00Z'));
    assert.equal(unidentified.entry.change, null);
    const again = await recordCheck(path, { ...report, serial: undefined, shutterCount: 100 }, new Date('2025-01-06T12:00:00Z'));
    assert.equal(again.entry.change, null);
    assert.equal(withChanges(await readHistory(path)).length, 6);
    const saved = await readFile(path, 'utf8');
    for (const privateValue of [report.serial, report.owner, report.ip]) assert.equal(saved.includes(privateValue), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('leaves existing history intact if its contents cannot be read', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'shutter-history-'));
  const path = join(directory, 'history.json');
  try {
    await writeFile(path, 'invalid JSON');
    await assert.rejects(recordCheck(path, { model: 'Camera', shutterCount: 1 }, new Date()));
    assert.equal(await readFile(path, 'utf8'), 'invalid JSON');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
