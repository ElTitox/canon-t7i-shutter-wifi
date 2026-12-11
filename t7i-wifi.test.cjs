const assert = require('node:assert/strict');
const { once } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { readFile } = require('node:fs/promises');
const net = require('node:net');
const { tmpdir } = require('node:os');
const { basename, join } = require('node:path');
const { Readable, Writable } = require('node:stream');
const test = require('node:test');
const { decodeCanonCounter, loadClientId, readCamera, readCanonShutterCounter } = require('./t7i-wifi.cjs');
const { readCameraDetails } = require('./canon-details.cjs');
const { formatCameraReport } = require('./camera-report.cjs');
const { confirmSave, saveCameraReport } = require('./save-report.cjs');

const exampleCounter = Buffer.from('00120000000000340000', 'hex');

test('decodes a counter and rejects a truncated reply', () => {
  assert.equal(decodeCanonCounter(exampleCounter), 0x1234);
  assert.throws(() => decodeCanonCounter(exampleCounter.subarray(0, 9)), /Expected 10/);
});

test('reuses a pairing ID within one checkout and generates a different ID elsewhere', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 't7i-test-'));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const firstPath = join(directory, 'first');
  const first = loadClientId(firstPath);
  assert.equal(first.length, 16);
  assert.deepEqual(loadClientId(firstPath), first);
  assert.notDeepEqual(loadClientId(join(directory, 'second')), first);
});

test('matches the upstream command frames and closes the monitor on a failed read', async () => {
  const calls = [];
  await assert.rejects(readCanonShutterCounter(async (code, params, data) => {
    calls.push([code, params, data?.toString('hex')]);
    return { result: code === 0x9053 ? 0x2002 : 0x2001, data: Buffer.alloc(0) };
  }), /Counter response 0x2002/);

  // openshuttercounter's captured MonReadAndGetData frame, using the shutter address.
  const readFrame = '4d6f6e52656164416e64476574446174610003000000'
    + '0200000002000000000000000000000000000000'
    + '0200000001100000000000000000000000000000'
    + '020000000a00000000000000000000000000000000000000';
  assert.deepEqual(calls, [
    [0x9052, [0, 0], '4d6f6e4f70656e00' + '00'.repeat(28)],
    [0x9052, [0, 1], readFrame],
    [0x9053, [0, 0, 1], undefined],
    [0x9052, [0, 0], '4d6f6e436c6f736500' + '00'.repeat(28)],
  ]);
});

function integer(size, value) {
  const buffer = Buffer.alloc(size);
  buffer.writeUIntLE(value, 0, size);
  return buffer;
}

function packet(type, ...parts) {
  const data = Buffer.concat(parts);
  return Buffer.concat([integer(4, data.length + 8), integer(4, type), data]);
}

function ptpString(value) {
  const data = Buffer.from(value + '\0', 'utf16le');
  return Buffer.concat([integer(1, data.length / 2), data]);
}

function codes(...values) {
  return Buffer.concat([integer(4, values.length), ...values.map(value => integer(2, value))]);
}

test('decodes the Canon metadata and renders the report with a separate local check date', async () => {
  const event = (kind, code, data) => Buffer.concat([
    integer(4, 12 + data.length), integer(4, kind), integer(4, code), data,
  ]);
  const prop = (code, data) => event(0xc189, code, Buffer.isBuffer(data) ? data : integer(4, data));
  const words = (...values) => Buffer.concat(values.map(value => integer(4, value)));
  const events = Buffer.concat([
    prop(0xd101, 0x28), prop(0xd111, 4), prop(0xd113, Date.UTC(2026, 0, 2, 3, 4, 5) / 1000),
    prop(0xd115, Buffer.from([0])), prop(0xd11b, 210), prop(0xd11e, 0x20001),
    prop(0xd120, words(2, 16, 6, 0, 4, 16, 1, 0, 3)),
    prop(0xd125, Buffer.from('Sample camera\x1b\0')), prop(0xd1a8, 1),
    prop(0xd1d8, Buffer.from('EF-S18-55mm f/3.5-5.6 IS STM\0')),
    event(0xc18a, 0xd101, words(3, 4, 0x25, 0x28, 0x38, 0x50)),
    words(8, 0),
  ]);
  const storageInfo = Buffer.alloc(26);
  storageInfo.writeUInt16LE(4);
  storageInfo.writeUInt16LE(1, 4);
  storageInfo.writeBigUInt64LE(8_125_000_000n, 6);
  storageInfo.writeBigUInt64LE(4_004_000_000n, 14);
  storageInfo.writeUInt32LE(0xffffffff, 22);
  let polls = 0;
  const calls = [];
  const run = async (operation, params) => {
    calls.push([operation, params]);
    const data = { 0x1004: words(1, 0x20001), 0x1005: storageInfo }[operation];
    return { result: 0x2001, data: data ?? (operation === 0x9116 && polls++ === 0 ? events : Buffer.alloc(0)) };
  };
  const details = await readCameraDetails(run, {
    operations: [0x9114, 0x9115, 0x9116, 0x1004, 0x1005],
    properties: [],
    serial: 'EXAMPLE1234',
  });
  assert.deepEqual(calls.filter(([code]) => code === 0x9114 || code === 0x9115), [
    [0x9114, [1]], [0x9115, [1]], [0x9115, [0]], [0x9114, [0]],
  ]);
  const report = formatCameraReport({
    ...details, model: 'Canon EOS Rebel T7i', firmware: '3-1.1.0', shutterCount: 4660,
  }, new Date(2026, 0, 2, 12));
  assert.match(report, /CANON EOS REBEL T7I \(EOS 800D\)/);
  assert.match(report, /Shutter count +4,660/);
  assert.match(report, /Serial number +EXAMPLE1234/);
  assert.match(report, /Firmware +1\.1\.0/);
  assert.match(report, /Owner name +Not set/);
  assert.match(report, /Nickname +Sample camera/);
  assert.doesNotMatch(report, /\x1b/);
  assert.match(report, /Battery level +75%/);
  assert.match(report, /Camera date and time +2026-01-02 03:04:05/);
  assert.match(report, /Current focal length +Not reported/);
  assert.match(report, /Lens focal range +18–55 mm/);
  assert.match(report, /Maximum aperture +f\/3\.5/);
  assert.match(report, /Minimum aperture +f\/22/);
  assert.match(report, /Image quality +RAW \+ JPEG L Fine/);
  assert.match(report, /Capacity +8\.13 GB \(8,125,000,000 bytes\)/);
  assert.match(report, /Free space +4\.00 GB \(4,004,000,000 bytes\)/);
  assert.match(report, /Card access +Read-only/);
  assert.match(report, /Shots remaining +210\n\n +Date checked +2026-01-02/);
});

test('reports an empty card slot without inventing capacity or free space', async () => {
  const details = await readCameraDetails(async () => ({ result: 0x2001, data: integer(4, 0) }), {
    operations: [0x1004],
    properties: [],
  });
  assert.equal(details.storage.present, false);
  assert.equal(details.storage.free, undefined);
  assert.equal(details.remainingShots, undefined);
});

test('accepts both cases for Y and N and asks again after other input', async () => {
  for (const [answers, expected] of [
    [['Y\n'], true], [['y\n'], true], [['N\n'], false], [['n\n'], false],
    [['maybe\n', ' y \n'], true], [[], false],
  ]) {
    let text = '';
    const output = new Writable({
      write(chunk, encoding, callback) {
        text += chunk.toString();
        callback();
      },
    });
    assert.equal(await confirmSave(Readable.from(answers), output), expected);
    assert.match(text, /Save this report to Downloads\? \[Y\/N\]/);
    if (answers.length > 1) assert.equal(text.match(/\[Y\/N\]/g).length, 2);
  }
});

test('writes the report verbatim and gives same-second saves distinct filenames', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 't7i-export-test-'));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const date = new Date(2026, 0, 2, 12, 34, 56);
  const first = 'Shutter count   4,660\nSerial number   EXAMPLE1234';
  const second = 'Shutter count   4,661\nNickname       Sample camera';
  const [firstPath, secondPath] = await Promise.all([
    saveCameraReport(first, { directory, date }),
    saveCameraReport(second, { directory, date }),
  ]);
  assert.deepEqual([basename(firstPath), basename(secondPath)].sort(), [
    't7i-report-2026-01-02_123456-2.txt', 't7i-report-2026-01-02_123456.txt',
  ]);
  assert.equal(await readFile(firstPath, 'utf8'), first + '\n');
  assert.equal(await readFile(secondPath, 'utf8'), second + '\n');
});

test('reads a shutter count through the paired PTP/IP command and event channels', { timeout: 5000 }, async () => {
  const handledOperations = [];
  const info = Buffer.concat([
    Buffer.alloc(8), ptpString(''), Buffer.alloc(2),
    codes(0x9052, 0x9053), codes(), codes(), codes(), codes(),
    ptpString('Canon'), ptpString('Canon EOS Rebel T7i'), ptpString('test'),
  ]);
  const server = net.createServer(socket => {
    let pending = Buffer.alloc(0);
    let transaction;
    socket.on('data', chunk => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 8 && pending.length >= pending.readUInt32LE()) {
        const frame = pending.subarray(0, pending.readUInt32LE());
        pending = pending.subarray(frame.length);
        const type = frame.readUInt32LE(4);
        if (type === 1) {
          socket.write(packet(2, integer(4, 1), Buffer.alloc(20)));
        } else if (type === 3) {
          socket.write(packet(4));
        } else if (type === 6) {
          const operation = frame.readUInt16LE(12);
          transaction = frame.subarray(14, 18);
          handledOperations.push(operation);
          const data = operation === 0x1001 ? info : operation === 0x9053 ? exampleCounter : null;
          if (data) {
            socket.write(Buffer.concat([
              packet(9, transaction, integer(4, data.length), integer(4, 0)),
              packet(12, transaction, data),
            ]));
          }
          if (operation !== 0x9052) {
            const result = operation === 0x1015 ? 0x2005 : 0x2001;
            socket.write(packet(7, integer(2, result), transaction));
          }
        } else if (type === 12) {
          socket.write(packet(7, integer(2, 0x2001), transaction));
        }
      }
    });
  });

  const channels = [];
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const count = await readCamera('127.0.0.1', Buffer.alloc(16), channels, server.address().port);
    assert.equal(count, 0x1234);
    assert.deepEqual(handledOperations, [0x1001, 0x1002, 0x1015, 0x9052, 0x9052, 0x9053, 0x9052, 0x1003]);
  } finally {
    for (const channel of channels) channel.destroy();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
