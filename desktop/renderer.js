const $ = id => document.getElementById(id);
const number = new Intl.NumberFormat('en-US');
const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'medium' });
const missing = '—';
const value = v => v === undefined || v === null ? missing : String(v);
const text = v => typeof v === 'string' ? v.replace(/[\x00-\x1f]/g, '').trim() : v;
const units = (v, suffix) => v == null ? undefined : `${v}${suffix}`;
const size = v => v == null ? undefined : `${(Number(v) / 1e9).toFixed(2)} GB (${number.format(BigInt(v))} bytes)`;
const changeText = change => change == null ? missing : (change > 0 ? '+' : '') + number.format(change);

let history = [];
let historyRevision = 0;
let busy = false;
let saving = false;
let latestReport = false;
let page = 'summary';

function fields(id, rows) {
  $(id).replaceChildren(...rows.map(([label, data]) => {
    const row = document.createElement('div');
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = label;
    description.textContent = value(data);
    row.append(term, description);
    return row;
  }));
}

function render(report = {}, checkedAt, entry) {
  const card = report.storage ?? {};
  const model = text(report.model) || 'No camera checked';
  $('count').textContent = report.shutterCount == null ? missing : number.format(report.shutterCount);
  $('model').textContent = model;
  $('checked').textContent = checkedAt ? dateFormat.format(new Date(checkedAt)) : missing;
  $('count-change').hidden = entry?.change == null;
  $('count-change').textContent = entry?.change == null ? '' : changeText(entry.change) + ' since previous check';
  $('count-change').classList.toggle('lower', entry?.change < 0);
  $('export-model').textContent = model;
  $('export-count').textContent = $('count').textContent;
  $('export-date').textContent = $('checked').textContent;

  fields('identity', [
    ['Serial number', text(report.serial)], ['Firmware', text(report.firmware)?.replace(/^\d+-(?=\d+\.\d+)/, '')],
    ['Owner name', text(report.owner) === '' ? 'Not set' : text(report.owner)],
    ['Nickname', text(report.nickname) === '' ? 'Not set' : text(report.nickname)],
  ]);

  $('battery-label').textContent = value(report.battery);
  const percentage = /^(\d+)%$/.exec(report.battery ?? '');
  const low = report.battery === 'Low';
  const filled = percentage ? Math.ceil(Number(percentage[1]) / 25) : low ? 1 : 0;
  $('battery-meter').classList.toggle('low', low || (percentage && Number(percentage[1]) <= 25));
  [...$('battery-meter').children].forEach((segment, index) => segment.classList.toggle('filled', index < filled));
  fields('camera-fields', [['Internal date & time', report.cameraTime]]);

  $('lens-model').textContent = report.lensPresent === false ? 'No lens attached' :
    text(report.lensName) || (report.lensPresent ? 'Attached (model unavailable)' : missing);
  fields('lens-fields', [
    ['Focal length', units(report.focalLength ?? report.fixedFocalLength, ' mm')], ['Focal range', units(report.focalRange, ' mm')],
    ['Current aperture', report.aperture == null ? undefined : 'f/' + report.aperture],
    ['Maximum aperture', report.maxAperture == null ? undefined : 'f/' + report.maxAperture],
    ['Minimum aperture', report.minAperture == null ? undefined : 'f/' + report.minAperture],
    ['Image quality', report.imageQuality],
  ]);

  const used = card.capacity && card.free != null ? Math.max(0, Math.min(100, (1 - Number(card.free) / Number(card.capacity)) * 100)) : null;
  $('storage-percent').textContent = used == null ? missing : used.toFixed(1) + '%';
  if (used == null) $('storage-bar').removeAttribute('value');
  else $('storage-bar').value = used;
  fields('storage-fields', [
    ['Card status', card.present == null ? undefined : card.present ? 'Inserted' : 'Not inserted'],
    ['Capacity', size(card.capacity)], ['Free space', size(card.free)],
    ['Card access', card.readOnly == null ? undefined : card.readOnly ? 'Read-only' : 'Read/write'],
    ['Shots remaining', report.remainingShots == null ? undefined : number.format(report.remainingShots)],
  ]);
}

function status(label, kind = '') {
  $('status').className = 'status ' + kind;
  $('status').replaceChildren(Object.assign(document.createElement('span'), { className: 'dot' }), document.createTextNode(label));
  $('status-dot').className = 'dot ' + kind;
  $('side-status').textContent = label;
}

const pages = {
  summary: ['Camera summary', 'Camera diagnostics over your local network'],
  history: ['Check history', 'Follow the recorded shutter count of your cameras'],
  connection: ['Connection guide', 'Pair your camera over Wi-Fi'],
  export: ['Report & export', 'Save a copy of your latest camera check'],
};
function show(name) {
  page = name;
  for (const view of Object.keys(pages)) $(view).hidden = view !== name;
  $('connection-panel').hidden = name !== 'summary' && name !== 'connection';
  document.querySelectorAll('.nav').forEach(button => {
    button.classList.toggle('active', button.dataset.page === name);
    button.setAttribute('aria-current', button.dataset.page === name ? 'page' : 'false');
  });
  [$('page-title').textContent, $('page-subtitle').textContent] = pages[name];
  if (name === 'history') renderHistory();
}
document.querySelectorAll('.nav').forEach(button => button.addEventListener('click', () => show(button.dataset.page)));
$('history-connect').addEventListener('click', () => show('summary'));

function cameraLabel(entry) {
  return entry.cameraKey ? `${entry.model} · ${entry.cameraKey.slice(0, 6).toUpperCase()}` : `${entry.model} · unidentified body`;
}

function visibleHistory() {
  const selected = $('history-camera').value;
  if (selected === 'all') return history;
  return history.filter(entry => (entry.cameraKey ?? 'unknown') === selected);
}

function updateHistory(entries) {
  history = entries;
  const select = $('history-camera');
  const previous = select.value;
  const groups = new Map();
  for (const entry of history) {
    const key = entry.cameraKey ?? 'unknown';
    if (!groups.has(key)) groups.set(key, entry.cameraKey ? cameraLabel(entry) : 'Unidentified camera bodies');
  }
  select.replaceChildren(new Option('All cameras', 'all'), ...[...groups].map(([key, label]) => new Option(label, key)));
  if ([...select.options].some(option => option.value === previous)) select.value = previous;
  select.disabled = history.length === 0;
  renderHistory();
}

function renderHistory() {
  const entries = visibleHistory();
  $('history-empty').hidden = entries.length > 0;
  $('history-data').hidden = entries.length === 0;
  if (!entries.length) return;
  const knownBody = entries[0].cameraKey && entries.every(entry => entry.cameraKey === entries[0].cameraKey);
  $('history-total').textContent = number.format(entries.length);
  $('history-latest').textContent = number.format(entries[0].shutterCount);
  $('history-change').textContent = knownBody ? changeText(entries[0].change) : missing;
  $('history-rows').replaceChildren(...entries.map(entry => {
    const row = document.createElement('tr');
    const values = [dateFormat.format(new Date(entry.checkedAt)), cameraLabel(entry), number.format(entry.shutterCount), changeText(entry.change)];
    values.forEach((content, index) => {
      const cell = document.createElement('td');
      cell.textContent = content;
      if (index === 3 && entry.change > 0) cell.className = 'positive';
      if (index === 3 && entry.change < 0) {
        cell.className = 'lower';
        cell.title = 'The camera returned a lower count than the previous reading.';
      }
      row.append(cell);
    });
    return row;
  }));
  $('chart-camera').textContent = knownBody ? cameraLabel(entries[0]) : '';
  const showChart = knownBody && entries.length >= 2;
  $('history-chart').hidden = !showChart;
  $('chart-empty').hidden = showChart;
  $('chart-empty').textContent = knownBody ? 'The trend will appear after the next check of this camera.' : 'Select an identified camera to view its trend.';
  if (showChart && page === 'history') drawChart(entries);
}

function drawChart(entries) {
  const canvas = $('history-chart');
  if (canvas.hidden || page !== 'history') return;
  const bounds = canvas.getBoundingClientRect();
  if (bounds.width <= 0 || bounds.height <= 0) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(bounds.width * dpr);
  canvas.height = Math.round(bounds.height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const width = bounds.width;
  const height = bounds.height;
  const left = 62, right = width - 15, top = 12, bottom = height - 35;
  const points = [...entries].reverse().map(entry => ({ time: Date.parse(entry.checkedAt), count: entry.shutterCount }));
  const counts = points.map(point => point.count);
  const minCount = Math.min(...counts);
  const maxCount = Math.max(...counts);
  const roughStep = Math.max(1, Math.ceil((maxCount - minCount) / 3));
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const step = [1, 2, 5, 10].map(factor => factor * magnitude).find(candidate => candidate >= roughStep);
  const minimum = Math.max(0, Math.floor(minCount / step) * step - step);
  const maximum = Math.ceil(maxCount / step) * step + step;
  const minTime = points[0].time;
  const maxTime = points.at(-1).time;
  const x = point => minTime === maxTime ? (left + right) / 2 : left + (point.time - minTime) / (maxTime - minTime) * (right - left);
  const y = count => bottom - (count - minimum) / (maximum - minimum) * (bottom - top);
  ctx.font = '12px "Segoe UI", sans-serif';
  ctx.fillStyle = '#adbbcc';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let count = minimum; count <= maximum; count += step) {
    const lineY = y(count);
    ctx.beginPath();
    ctx.strokeStyle = '#394657';
    ctx.moveTo(left, lineY);
    ctx.lineTo(right, lineY);
    ctx.stroke();
    ctx.fillText(number.format(count), left - 8, lineY);
  }
  ctx.strokeStyle = '#87c7ff';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  points.forEach((point, index) => index ? ctx.lineTo(x(point), y(point.count)) : ctx.moveTo(x(point), y(point.count)));
  ctx.stroke();
  ctx.fillStyle = '#87c7ff';
  for (const point of points) {
    ctx.beginPath();
    ctx.arc(x(point), y(point.count), 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#adbbcc';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText(dateFormat.format(new Date(minTime)), left, bottom + 10);
  if (maxTime !== minTime && width > 430) {
    ctx.textAlign = 'right';
    ctx.fillText(dateFormat.format(new Date(maxTime)), right, bottom + 10);
  }
}
$('history-camera').addEventListener('change', renderHistory);
window.addEventListener('resize', () => { if (page === 'history') renderHistory(); });

function syncConnectionControls() {
  $('connect').disabled = busy || saving || !$('host').value.trim();
  $('host').disabled = $('camera-choice').disabled = busy;
  $('save').disabled = $('save-pdf').disabled = busy || saving || !latestReport;
  $('include-owner').disabled = busy || saving;
}

async function searchCameras() {
  const initialHost = $('host').value.trim();
  $('discover').disabled = true;
  $('discovery-message').textContent = 'Searching your local network…';
  $('discovered').hidden = true;
  try {
    const cameras = await window.camera.discover();
    const choice = $('camera-choice');
    choice.replaceChildren(new Option('Choose your camera', ''), ...cameras.map(camera => new Option(camera.model + ' · ' + camera.address, camera.address)));
    if (cameras.length) {
      $('discovered').hidden = false;
      const existing = cameras.find(camera => camera.address === $('host').value.trim());
      if (existing) choice.value = existing.address;
      else if (!busy && $('host').value.trim() === initialHost && cameras.length === 1) {
        choice.value = cameras[0].address;
        $('host').value = choice.value;
        $('manual').open = false;
      } else if ($('host').value.trim()) {
        $('manual').open = true;
      }
      $('discovery-message').textContent = cameras.length === 1 ? 'Camera found. Connect when ready.' : cameras.length + ' cameras found. Choose yours.';
    } else {
      $('discovery-message').textContent = 'No camera found. Enable camera Wi-Fi pairing and search again.';
      if ($('host').value.trim()) $('manual').open = true;
    }
  } catch {
    $('discovery-message').textContent = 'Network discovery unavailable. Try entering the camera IP manually.';
    $('manual').open = true;
  } finally {
    $('discover').disabled = false;
    syncConnectionControls();
  }
}
$('discover').addEventListener('click', searchCameras);
$('camera-choice').addEventListener('change', () => {
  $('host').value = $('camera-choice').value;
  if ($('host').value) $('manual').open = false;
  syncConnectionControls();
});
$('host').addEventListener('input', () => {
  $('camera-choice').value = $('host').value.trim();
  syncConnectionControls();
});
window.camera.onPairing(() => { $('message').textContent = 'Confirm T7i Shutter Wi-Fi on the camera if prompted. Reading camera information…'; });

$('connect-form').addEventListener('submit', async event => {
  event.preventDefault();
  const host = $('host').value.trim();
  if (busy || saving || !host) return;
  busy = true;
  latestReport = false;
  syncConnectionControls();
  status('Checking camera', 'working');
  $('message').textContent = 'Connecting to the camera…';
  try {
    const result = await window.camera.inspect(host);
    render(result.report, result.checkedAt, result.entry);
    status('Check complete', 'connected');
    const message = result.report.detailsError ? 'Shutter count received. Some camera details were unavailable.' : 'Camera check complete. Your report is ready.';
    $('message').textContent = [message, result.historyError].filter(Boolean).join(' ');
    latestReport = true;
    $('save-status').textContent = 'Your latest check is ready to export.';
    if (result.history) {
      historyRevision++;
      updateHistory(result.history);
      $('history-description').textContent = 'Successful checks are recorded on this computer.';
    } else if (result.historyError) {
      $('history-description').textContent = result.historyError;
    }
    show('summary');
  } catch (error) {
    status('Check failed', 'error');
    $('message').textContent = error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    render();
    $('save-status').textContent = 'Check a camera to enable export.';
  } finally {
    busy = false;
    syncConnectionControls();
  }
});

async function saveReport(format) {
  if (busy || saving || !latestReport) return;
  saving = true;
  syncConnectionControls();
  $('save-status').textContent = 'Saving your report…';
  try {
    if (format === 'pdf') {
      const result = await window.camera.savePdf($('include-owner').checked);
      $('save-status').textContent = 'PDF and SHA-256 checksum saved to Downloads: ' + result.path;
    } else {
      const path = await window.camera.save();
      $('save-status').textContent = 'Saved to ' + path;
    }
    $('show-file').disabled = false;
  } catch (error) {
    $('save-status').textContent = error.message;
  } finally {
    saving = false;
    syncConnectionControls();
  }
}
$('save').addEventListener('click', () => saveReport('txt'));
$('save-pdf').addEventListener('click', () => saveReport('pdf'));
$('show-file').addEventListener('click', () => window.camera.showFile());
$('project').addEventListener('click', () => window.camera.openProject());
async function loadHistory() {
  const revision = historyRevision;
  try {
    const entries = await window.camera.history();
    if (revision === historyRevision) updateHistory(entries);
  } catch {
    if (revision === historyRevision) $('history-description').textContent = 'Local history could not be loaded.';
  }
}
render();
show('summary');
syncConnectionControls();
loadHistory();
searchCameras();
