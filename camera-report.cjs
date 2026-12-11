const { cleanText } = require('./canon-details.cjs');

const number = new Intl.NumberFormat('en-US');
const unreported = 'Not reported';
const divider = '-'.repeat(70);
const border = '='.repeat(70);

function field(label, value) {
  return `  ${label.padEnd(23)} ${value ?? unreported}`;
}

function formatStorageSize(value) {
  if (value === undefined) return undefined;
  const bytes = BigInt(value);
  const hundredthsOfGb = (bytes + 5_000_000n) / 10_000_000n;
  const whole = number.format(hundredthsOfGb / 100n);
  const fraction = String(hundredthsOfGb % 100n).padStart(2, '0');
  return `${whole}.${fraction} GB (${number.format(bytes)} bytes)`;
}

function aperture(value) {
  return value === undefined ? undefined : `f/${value}`;
}

function localDate(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

function formatCameraReport(report, date = new Date()) {
  const model = cleanText(report.model);
  const alias = /rebel t7i|kiss x9i/i.test(model) ? ' (EOS 800D)' : '';
  const firmware = cleanText(report.firmware)?.replace(/^\d+-(?=\d+\.\d+)/, '');
  const card = report.storage ?? {};
  const lens = report.lensPresent === false ? 'No lens attached'
    : cleanText(report.lensName) || (report.lensPresent ? 'Attached (model not reported)' : undefined);
  const sdStatus = card.present === true ? 'Inserted' : card.present === false ? 'Not inserted' : undefined;
  const sdAccess = card.readOnly === true ? 'Read-only' : card.readOnly === false ? 'Read/write' : undefined;
  const lensLength = report.focalLength !== undefined ? `${report.focalLength} mm`
    : report.fixedFocalLength !== undefined ? `${report.fixedFocalLength} mm (prime lens)` : undefined;
  const ratedFocalRange = report.focalRange ? `${report.focalRange} mm` : undefined;
  const remaining = report.remainingShots === undefined ? undefined : number.format(report.remainingShots);
  const minAperture = aperture(report.minAperture);
  const maxAperture = aperture(report.maxAperture);

  return [
    border,
    `  ${model.toUpperCase()}${alias}`,
    field('Shutter count', number.format(report.shutterCount)),
    divider,
    '  CAMERA',
    field('Serial number', cleanText(report.serial) || undefined),
    field('Firmware', firmware || undefined),
    field('Owner name', (cleanText(report.owner) ?? unreported) || 'Not set'),
    field('Nickname', (cleanText(report.nickname) ?? unreported) || 'Not set'),
    field('Battery level', report.battery),
    field('Camera date and time', report.cameraTime),
    divider,
    '  LENS & IMAGE',
    field('Lens', lens),
    field('Current focal length', lensLength),
    ...(ratedFocalRange ? [field('Lens focal range', ratedFocalRange)] : []),
    field('Current aperture', aperture(report.aperture)),
    field('Maximum aperture', maxAperture),
    field('Minimum aperture', minAperture),
    field('Image quality', report.imageQuality),
    divider,
    '  SD CARD',
    field('Status', sdStatus),
    field('Capacity', formatStorageSize(card.capacity)),
    field('Free space', formatStorageSize(card.free)),
    field('Card access', sdAccess),
    field('Shots remaining', remaining),
    '',
    field('Date checked', localDate(date)),
    border,
  ].join('\n');
}

module.exports = { formatCameraReport };
