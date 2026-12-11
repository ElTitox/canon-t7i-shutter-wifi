const assert = require('node:assert/strict');
const { once } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const net = require('node:net');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { decodeCanonCounter, loadClientId, readCamera, readCanonShutterCounter } = require('./t7i-wifi.cjs');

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
