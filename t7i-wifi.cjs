const net = require('node:net');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { readCameraDetails } = require('./canon-details.cjs');
const { formatCameraReport } = require('./camera-report.cjs');
const { confirmSave, saveCameraReport } = require('./save-report.cjs');

const clientName = Buffer.from('T7i Shutter Wi-Fi\0', 'utf16le');
const pairingPath = join(__dirname, '.ptpip-client-id');
const usage = 'Usage: node t7i-wifi.cjs CAMERA_IPV4_ADDRESS';

function loadClientId(path = pairingPath) {
  try {
    return readClientId(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  try {
    // Exclusive creation preserves the first ID if a second process starts.
    writeFileSync(path, randomBytes(16).toString('hex') + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return readClientId(path);
}

function readClientId(path) {
  const id = readFileSync(path, 'utf8').trim();
  if (!/^[a-f0-9]{32}$/i.test(id)) throw new Error('Invalid .ptpip-client-id. If another reader is starting, wait for it to finish and retry.');
  return Buffer.from(id, 'hex');
}

function uint32(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
}

async function connect(host, port, channels) {
  const socket = net.createConnection({ host, port });
  channels.push(socket);
  socket.setTimeout(40000, () => socket.destroy(new Error('Camera connection timed out')));
  const reader = socket[Symbol.asyncIterator]();
  let pending = Buffer.alloc(0);

  function send(type, body) {
    socket.write(Buffer.concat([uint32(body.length + 8), uint32(type), body]));
  }

  async function receive() {
    while (true) {
      if (pending.length >= 8) {
        const length = pending.readUInt32LE();
        if (length < 8 || length > 1024 * 1024) throw new Error('Invalid PTP/IP packet length');
        if (pending.length >= length) {
          const packet = { type: pending.readUInt32LE(4), body: pending.subarray(8, length) };
          pending = pending.subarray(length);
          if (packet.type === 13) {
            send(14, Buffer.alloc(0));
            continue;
          }
          return packet;
        }
      }
      const { value, done } = await reader.next();
      if (done) throw new Error('Camera closed the connection');
      pending = Buffer.concat([pending, value]);
    }
  }

  await once(socket, 'connect');
  return {
    send,
    receive,
    setTimeout: milliseconds => socket.setTimeout(milliseconds),
    isOpen: () => !socket.destroyed,
  };
}

async function operation(commands, code, transaction, params = [], payload) {
  const body = Buffer.alloc(10 + 4 * params.length);
  body.writeUInt32LE(payload ? 2 : 1);
  body.writeUInt16LE(code, 4);
  body.writeUInt32LE(transaction, 6);
  for (const [index, param] of params.entries()) body.writeUInt32LE(param, 10 + 4 * index);
  commands.send(6, body);
  if (payload) {
    commands.send(9, Buffer.concat([uint32(transaction), uint32(payload.length), uint32(0)]));
    commands.send(12, Buffer.concat([uint32(transaction), payload]));
  }
  const chunks = [];
  let total = 0;
  while (true) {
    const packet = await commands.receive();
    switch (packet.type) {
      case 7:
        if (packet.body.readUInt32LE(2) !== transaction) throw new Error('Response transaction ID did not match the request');
        return { result: packet.body.readUInt16LE(), data: Buffer.concat(chunks) };
      case 9:
        if (packet.body.readUInt32LE() !== transaction) throw new Error('Start-data transaction ID did not match the request');
        break;
      case 10:
      case 12:
        if (packet.body.readUInt32LE() !== transaction) throw new Error('Data transaction ID did not match the request');
        total += packet.body.length - 4;
        if (total > 1024 * 1024) throw new Error('PTP/IP response exceeded the size limit');
        chunks.push(packet.body.subarray(4));
        break;
      default:
        throw new Error(`Unexpected PTP/IP packet type (${packet.type})`);
    }
  }
}

function identify(data) {
  let offset = 8;
  function readString() {
    const length = data.readUInt8(offset++) * 2;
    if (offset + length > data.length) throw new Error('Truncated PTP/IP string');
    const value = data.toString('utf16le', offset, offset + Math.max(0, length - 2));
    offset += length;
    return value;
  }
  function readCodes() {
    const length = data.readUInt32LE(offset);
    offset += 4;
    if (length > (data.length - offset) / 2) throw new Error('Truncated PTP/IP code list');
    const codes = [];
    for (let index = 0; index < length; index++) {
      codes.push(data.readUInt16LE(offset));
      offset += 2;
    }
    return codes;
  }
  readString();
  offset += 2;
  const operations = readCodes();
  readCodes();
  const properties = readCodes();
  readCodes();
  readCodes();
  const manufacturer = readString();
  const model = readString();
  const firmware = readString();
  const serial = offset < data.length ? readString() : undefined;
  return { operations, properties, manufacturer, model, firmware, serial };
}

const hex = (code) => `0x${code.toString(16).toUpperCase()}`;

// Empirical two-byte decoding from openshuttercounter, MIT, Maxime VISONNEAU.
function decodeCanonCounter(data) {
  if (data.length !== 10) throw new Error(`Expected 10 counter bytes, received ${data.length}`);
  const lowByte = data.subarray(2).findLast(value => value !== 0) ?? 0;
  return (data[1] << 8) | lowByte;
}

async function readCanonShutterCounter(run) {
  // The fixed payloads follow the captured frames from openshuttercounter.
  // For the shutter read the documented address is 0x1001.
  const open = Buffer.concat([Buffer.from('MonOpen\0', 'ascii'), Buffer.alloc(28)]);
  const close = Buffer.concat([Buffer.from('MonClose\0', 'ascii'), Buffer.alloc(28)]);
  const read = Buffer.alloc(86);
  read.write('MonReadAndGetData\0', 'ascii');
  read.writeUInt32LE(3, 18);
  read.writeUInt32LE(2, 22);
  read.writeUInt32LE(2, 26);
  read.writeUInt32LE(2, 42);
  read.writeUInt32LE(0x1001, 46);
  read.writeUInt32LE(2, 62);
  read.writeUInt32LE(10, 66);

  async function send(payload, replyExpected, step) {
    const response = await run(0x9052, [0, replyExpected ? 1 : 0], payload);
    if (response.result !== 0x2001) throw new Error(`${step} returned ${hex(response.result)}`);
  }

  await send(open, false, 'Opening the counter monitor');
  try {
    await send(read, true, 'Requesting the shutter counter');
    const response = await run(0x9053, [0, 0, 1]);
    if (response.result !== 0x2001 || response.data.length !== 10) {
      throw new Error(`Counter response ${hex(response.result)}, ${response.data.length} bytes`);
    }
    return decodeCanonCounter(response.data);
  } finally {
    await send(close, false, 'Closing the counter monitor');
  }
}

async function inspectCamera(host, clientId, channels, { port = 15740, includeDetails = true, onPairing } = {}) {
  const commands = await connect(host, port, channels);
  onPairing?.();
  commands.send(1, Buffer.concat([clientId, clientName, uint32(0x00010000)]));
  const init = await commands.receive();
  if (init.type === 5) throw new Error(`Camera refused pairing (${init.body.readUInt32LE()})`);
  if (init.type !== 2 || init.body.length < 24) throw new Error('Unexpected pairing response');

  const events = await connect(host, port, channels);
  events.send(3, init.body.subarray(0, 4));
  if ((await events.receive()).type !== 4) throw new Error('Camera refused the event channel');

  const info = await operation(commands, 0x1001, 0);
  if (info.result !== 0x2001) throw new Error(`Camera rejected the device information request (${hex(info.result)})`);
  const identity = identify(info.data);
  const intendedModel = /^(?:canon )?(?:eos )?(?:rebel t7i|800d|kiss x9i)$/i;
  if (!intendedModel.test(identity.model)) throw new Error('Camera is not a Rebel T7i, EOS 800D, or Kiss X9i');
  const opened = await operation(commands, 0x1002, 0, [1]);
  if (opened.result !== 0x2001) throw new Error(`Could not open the PTP session (${hex(opened.result)})`);

  let transaction = 1;
  const run = (code, params, payload) => operation(commands, code, transaction++, params, payload);
  try {
    const response = await run(0x1015, [0xd1ac]);
    let shutterCount;
    if (response.result === 0x2001 && response.data.length === 4) {
      shutterCount = response.data.readUInt32LE();
    } else if ([0x9052, 0x9053].every(code => identity.operations.includes(code))) {
      shutterCount = await readCanonShutterCounter(run);
    } else {
      throw new Error(`Camera did not return a shutter count (${hex(response.result)}; ${response.data.length} bytes).`);
    }

    let details = {};
    if (includeDetails) {
      commands.setTimeout(6000);
      try {
        details = await readCameraDetails(run, identity);
      } catch (error) {
        details = { detailsError: error.message };
      }
    }
    return { model: identity.model, firmware: identity.firmware, serial: identity.serial, shutterCount, ...details };
  } finally {
    if (commands.isOpen()) await run(0x1003);
  }
}

async function readCamera(host, clientId, channels, port = 15740) {
  const report = await inspectCamera(host, clientId, channels, { port, includeDetails: false });
  return report.shutterCount;
}

async function runCli(host) {
  const channels = [];
  const onPairing = existsSync(pairingPath) ? undefined : () => {
    console.error('Confirm “T7i Shutter Wi-Fi” on the camera if prompted.');
  };
  let report;
  try {
    report = await inspectCamera(host, loadClientId(), channels, { onPairing });
  } finally {
    for (const channel of channels) channel.destroy();
  }
  const checkedAt = new Date();
  const reportText = formatCameraReport(report, checkedAt);
  console.log(reportText);
  if (report.detailsError) console.error(`Camera details incomplete: ${report.detailsError}`);

  if (process.stdin.isTTY && process.stdout.isTTY && await confirmSave()) {
    try {
      const path = await saveCameraReport(reportText, { date: checkedAt });
      console.log(`Report saved to ${path}`);
    } catch (error) {
      throw new Error(`Could not save the report to Downloads: ${error.message}`, { cause: error });
    }
  }
}

if (require.main === module) {
  const host = process.argv[2];
  if (host === '--help' && process.argv.length === 3) {
    console.log(usage);
  } else if (!host || !net.isIPv4(host) || process.argv.length !== 3) {
    console.error(usage);
    process.exitCode = 2;
  } else {
    runCli(host).catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
  }
}

module.exports = { decodeCanonCounter, inspectCamera, loadClientId, readCamera, readCanonShutterCounter };
