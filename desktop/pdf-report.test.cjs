const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createReportDocument } = require('./pdf-report.cjs');
const { savePdfReport } = require('../save-report.cjs');

test('builds a stable fingerprint of the displayed report and escapes camera-supplied text', () => {
  const report = { model: 'Canon EOS Rebel T7i', serial: '<example>', firmware: '1.1.0', shutterCount: 34567, owner: '<owner>', nickname: 'Example Nickname' };
  const date = new Date('2025-02-03T04:05:06Z');
  const first = createReportDocument(report, date);
  const again = createReportDocument(report, date);
  assert.equal(first.fingerprint, again.fingerprint);
  assert.equal(first.fingerprint, createHash('sha256').update(JSON.stringify(first.payload)).digest('hex'));
  assert.match(first.html, /34,567/);
  assert.match(first.html, /&lt;example&gt;/);
  assert.equal(first.html.includes('<example>'), false);
  assert.equal(first.html.includes('Example Nickname'), false);
  assert.equal(first.html.includes('&lt;owner&gt;'), false);
  const withOwner = createReportDocument(report, date, { includeOwner: true });
  assert.match(withOwner.html, /&lt;owner&gt;/);
  assert.match(withOwner.html, /Example Nickname/);
  assert.notEqual(withOwner.fingerprint, first.fingerprint);
  assert.notEqual(createReportDocument({ ...report, shutterCount: 34568 }, date).fingerprint, first.fingerprint);
});

test('saves separate PDF and matching checksum files without overwriting earlier exports', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'shutter-pdf-'));
  const date = new Date('2025-02-03T04:05:06Z');
  const first = Buffer.from('%PDF-1.7\nfirst sample');
  const second = Buffer.from('%PDF-1.7\nsecond sample');
  try {
    const files = await Promise.all([
      savePdfReport(first, { directory, date }),
      savePdfReport(second, { directory, date }),
    ]);
    assert.notEqual(files[0].path, files[1].path);
    for (let index = 0; index < files.length; index++) {
      const saved = await readFile(files[index].path);
      assert.deepEqual(saved, [first, second][index]);
      const checksum = (await readFile(files[index].checksumPath, 'utf8')).trim();
      assert.equal(checksum, createHash('sha256').update(saved).digest('hex'));
    }
    await assert.rejects(savePdfReport(Buffer.from('invalid'), { directory, date }), /Invalid PDF/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
