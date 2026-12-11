const { setTimeout: delay } = require('node:timers/promises');

// Canon EOS property IDs and event/storage layouts documented by libgphoto2.
const eos = {
  aperture: 0xd101,
  battery: 0xd111,
  clock: 0xd113,
  owner: 0xd115,
  availableShots: 0xd11b,
  storage: 0xd11e,
  imageQuality: 0xd120,
  sdImageQuality: 0xd122,
  nickname: 0xd125,
  utcClock: 0xd17c,
  lensStatus: 0xd1a8,
  serial: 0xd1af,
  lensName: 0xd1d8,
};

const batteryLevels = new Map([[0, 'Low'], [1, '50%'], [2, '100%'], [4, '75%'], [5, '25%']]);
const jpegSizes = new Map([[0, 'L'], [1, 'M'], [2, 'S'], [5, 'M1'], [6, 'M2'], [14, 'S1'], [15, 'S2'], [16, 'S3']]);
const jpegCompression = new Map([[2, 'Normal'], [3, 'Fine']]);
const apertures = new Map([
  [8, 1], [11, 1.1], [12, 1.2], [13, 1.2], [16, 1.4], [19, 1.6], [20, 1.8], [21, 1.8],
  [24, 2], [27, 2.2], [28, 2.5], [29, 2.5], [32, 2.8], [35, 3.2], [36, 3.5], [37, 3.5],
  [40, 4], [43, 4.5], [44, 4.5], [45, 5], [48, 5.6], [51, 6.3], [52, 6.7], [53, 7.1],
  [56, 8], [59, 9], [60, 9.5], [61, 10], [64, 11], [67, 13], [68, 13], [69, 14],
  [72, 16], [75, 18], [76, 19], [77, 20], [80, 22], [83, 25], [84, 27], [85, 29],
  [88, 32], [91, 36], [92, 38], [93, 40], [96, 45], [99, 51], [100, 54], [101, 57],
  [104, 64], [107, 72], [108, 76], [109, 81], [112, 91],
]);

function cleanText(value) {
  return value?.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/ {2,}/g, ' ').trim();
}

function canonText(data) {
  return data === undefined ? undefined : cleanText(data.toString('utf8').split('\0', 1)[0]);
}

function unsigned(data, width = 4) {
  return data?.length >= width ? data.readUIntLE(0, width) : undefined;
}

function parseEvents(data, values, choices) {
  for (let offset = 0; offset + 8 <= data.length;) {
    const length = data.readUInt32LE(offset);
    const kind = data.readUInt32LE(offset + 4);
    if (kind === 0 || length < 8 || offset + length > data.length) break;
    if (length >= 12) {
      const code = data.readUInt32LE(offset + 8);
      const payload = data.subarray(offset + 12, offset + length);
      if (kind === 0xc189 && Object.values(eos).includes(code)) values.set(code, payload);
      if (kind === 0xc18a && code === eos.aperture && payload.length >= 8 && payload.readUInt32LE() === 3) {
        const count = payload.readUInt32LE(4);
        if (count <= (payload.length - 8) / 4) {
          const codes = Array.from({ length: count }, (_, index) => payload.readUInt32LE(8 + index * 4));
          choices.set(code, codes);
        }
      }
    }
    offset += length;
  }
}

function decodeImageQuality(data) {
  const count = unsigned(data);
  if (count !== 1 && count !== 2) return undefined;
  const formats = [];
  for (let index = 0, offset = 4; index < count; index++, offset += 16) {
    if (offset + 16 > data.length || data.readUInt32LE(offset) !== 16) return undefined;
    const type = data.readUInt32LE(offset + 4);
    const size = data.readUInt32LE(offset + 8);
    const compression = data.readUInt32LE(offset + 12);
    if (type === 6) {
      formats.push(compression === 3 ? 'C-RAW' : size === 1 ? 'M-RAW' : size === 2 ? 'S-RAW' : 'RAW');
    } else if (type === 1) {
      formats.push(['JPEG', jpegSizes.get(size), jpegCompression.get(compression)].filter(Boolean).join(' '));
    } else {
      return undefined;
    }
  }
  return formats.join(' + ');
}

function parseStorage(data) {
  if (data.length < 26) return undefined;
  const type = data.readUInt16LE();
  const access = data.readUInt16LE(4);
  const capacity = data.readBigUInt64LE(6);
  const free = data.readBigUInt64LE(14);
  const freeImages = data.readUInt32LE(22);
  return {
    removable: type === 2 || type === 4,
    readOnly: access === 0 ? false : access === 1 || access === 2 ? true : undefined,
    capacity: capacity === 0xffffffffffffffffn ? undefined : capacity,
    free: free === 0xffffffffffffffffn ? undefined : free,
    freeImages: freeImages === 0xffffffff ? undefined : freeImages,
  };
}

async function readStorage(run, supports, activeStorage) {
  const idOp = [0x1004, 0x9101].find(supports);
  const infoOp = [0x1005, 0x9102].find(supports);
  if (!idOp) return {};
  const response = await run(idOp);
  if (response.result === 0x2013) return { present: false };
  const count = unsigned(response.data);
  if (response.result !== 0x2001 || count === undefined || count > (response.data.length - 4) / 4) return {};
  if (count === 0) return { present: false };
  if (!infoOp) return {};
  const ids = Array.from({ length: count }, (_, index) => response.data.readUInt32LE(4 + index * 4));
  // The low word identifies a logical store. A zero low word is a physical slot.
  const mounted = ids.filter(id => (id & 0xffff) !== 0 && id !== 0xffffffff);
  if (!mounted.length) return { present: false };
  const preferred = mounted.find(id => id === activeStorage) ?? mounted[0];
  const info = await run(infoOp, [preferred]);
  if (info.result === 0x2013) return { present: false };
  const storage = info.result === 0x2001 ? parseStorage(info.data) : undefined;
  return storage?.removable ? { present: true, ...storage } : {};
}

async function readCanonEvents(run, supports) {
  const values = new Map();
  const choices = new Map();
  if (!supports(0x9115) || !supports(0x9116)) return { values, choices };

  async function poll() {
    const update = await run(0x9116);
    if (update.result === 0x2001) parseEvents(update.data, values, choices);
  }

  const remote = supports(0x9114) && (await run(0x9114, [1])).result === 0x2001;
  let events = false;
  try {
    events = (await run(0x9115, [1])).result === 0x2001;
    if (events) {
      await poll();
      // Initial property snapshots can arrive in a second event batch.
      await delay(75);
      await poll();
    }
  } finally {
    try {
      if (events) await run(0x9115, [0]);
    } finally {
      if (remote) await run(0x9114, [0]);
    }
  }
  return { values, choices };
}

function formatCameraTime(local, utc) {
  if (local === undefined && utc === undefined) return undefined;
  const value = new Date((local ?? utc) * 1000).toISOString().slice(0, 19).replace('T', ' ');
  return local === undefined ? value + ' UTC' : value;
}

async function readCameraDetails(run, identity) {
  const supports = code => identity.operations.includes(code);
  const readStandard = async (code, width) => {
    if (!supports(0x1015) || !identity.properties.includes(code)) return undefined;
    const result = await run(0x1015, [code]);
    return result.result === 0x2001 ? unsigned(result.data, width) : undefined;
  };
  const { values, choices } = await readCanonEvents(run, supports);
  const number = (code, width) => unsigned(values.get(code), width);
  const activeStorage = number(eos.storage);
  const storage = await readStorage(run, supports, activeStorage);
  const lensStatus = number(eos.lensStatus, 2);
  const lensName = canonText(values.get(eos.lensName));
  const lensPresent = lensStatus === 0 ? false : Boolean(lensName) || lensStatus === 1 ? true : undefined;
  const focalSpec = lensName?.match(/(\d+(?:\.\d+)?)\s*(?:[-–]\s*(\d+(?:\.\d+)?))?\s*mm\b/i);
  const battery = await readStandard(0x5001, 1);
  const focalLength = await readStandard(0x5008, 4);
  const standardAperture = await readStandard(0x5007, 2);
  const aperture = standardAperture > 0 ? standardAperture / 100 : apertures.get(number(eos.aperture, 2));
  const apertureChoices = (choices.get(eos.aperture) ?? []).map(code => apertures.get(code)).filter(Boolean);
  const shots = number(eos.availableShots);

  return {
    serial: canonText(values.get(eos.serial)) || identity.serial,
    owner: canonText(values.get(eos.owner)),
    nickname: canonText(values.get(eos.nickname)),
    battery: battery <= 100 ? `${battery}%` : batteryLevels.get(number(eos.battery, 2)),
    cameraTime: formatCameraTime(number(eos.clock), number(eos.utcClock)),
    imageQuality: decodeImageQuality(values.get(eos.imageQuality)) ?? decodeImageQuality(values.get(eos.sdImageQuality)),
    storage,
    remainingShots: storage.present === false ? undefined
      : shots === 0xffffffff ? storage.freeImages : shots ?? storage.freeImages,
    lensPresent,
    lensName,
    focalLength: focalLength > 0 ? focalLength / 100 : undefined,
    focalRange: focalSpec?.[2] ? `${focalSpec[1]}–${focalSpec[2]}` : undefined,
    fixedFocalLength: focalSpec && !focalSpec[2] ? Number(focalSpec[1]) : undefined,
    aperture,
    maxAperture: apertureChoices.length ? Math.min(...apertureChoices) : undefined,
    minAperture: apertureChoices.length ? Math.max(...apertureChoices) : undefined,
  };
}

module.exports = { cleanText, readCameraDetails };
