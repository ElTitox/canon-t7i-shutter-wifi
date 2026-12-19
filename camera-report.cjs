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

function cameraReportData(report) {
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

  return {
    model: model + alias,
    shutterCount: number.format(report.shutterCount),
    sections: [
      { title: 'Camera', fields: [
        ['Serial number', cleanText(report.serial) || undefined],
        ['Firmware', firmware || undefined],
        ['Owner name', (cleanText(report.owner) ?? unreported) || 'Not set'],
        ['Nickname', (cleanText(report.nickname) ?? unreported) || 'Not set'],
        ['Battery level', report.battery],
        ['Camera date and time', report.cameraTime],
      ] },
      { title: 'Lens & image', fields: [
        ['Lens', lens],
        ['Current focal length', lensLength],
        ...(ratedFocalRange ? [['Lens focal range', ratedFocalRange]] : []),
        ['Current aperture', aperture(report.aperture)],
        ['Maximum aperture', maxAperture],
        ['Minimum aperture', minAperture],
        ['Image quality', report.imageQuality],
      ] },
      { title: 'SD card', fields: [
        ['Status', sdStatus],
        ['Capacity', formatStorageSize(card.capacity)],
        ['Free space', formatStorageSize(card.free)],
        ['Card access', sdAccess],
        ['Shots remaining', remaining],
      ] },
    ],
  };
}

function formatCameraReport(report, date = new Date()) {
  const data = cameraReportData(report);
  return [
    border,
    `  ${data.model.toUpperCase()}`,
    field('Shutter count', data.shutterCount),
    ...data.sections.flatMap(section => [divider, '  ' + section.title.toUpperCase(), ...section.fields.map(([label, value]) => field(label, value))]),
    '',
    field('Date checked', localDate(date)),
    border,
  ].join('\n');
}

module.exports = { cameraReportData, formatCameraReport };
