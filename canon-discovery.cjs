const dgram = require('node:dgram');
const http = require('node:http');
const { isIPv4 } = require('node:net');
const { networkInterfaces } = require('node:os');

const group = '239.255.255.250';
const port = 1900;
const service = 'urn:schemas-canon-com:service:ICPO-WFTEOSSystemService:1';

function parseAnnouncement(message, address) {
  if (!isIPv4(address)) return;
  const [first, ...lines] = message.toString('utf8').split(/\r?\n/);
  if (!/^(?:NOTIFY \* HTTP\/1\.[01]|HTTP\/1\.[01] 200\b)/i.test(first)) return;
  const headers = new Map();
  for (const line of lines) {
    const separator = line.indexOf(':');
    if (separator > 0) headers.set(line.slice(0, separator).trim().toLowerCase(), line.slice(separator + 1).trim());
  }
  if (headers.get('nts') === 'ssdp:byebye') return;
  const target = headers.get('nt') ?? headers.get('st');
  const server = headers.get('server') ?? '';
  if (target?.toLowerCase() !== service.toLowerCase() &&
      !/Canon Device Discovery/i.test(server)) return;
  // Only fetch a description served by the actual IPv4 sender.
  let location;
  try {
    const url = new URL(headers.get('location'));
    if (url.protocol === 'http:' && url.hostname === address && !url.username && !url.password) location = url.href;
  } catch {}
  return { address, location };
}

function descriptionModel(xml) {
  const model = xml.match(/<(?:\w+:)?modelName\b[^>]*>([^<]+)<\/(?:\w+:)?modelName>/i)?.[1];
  if (!model) return;
  return model.replace(/&(?:amp|lt|gt|quot|apos);/g, entity => ({
    '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'",
  })[entity]).trim().slice(0, 120);
}

function fetchModel(location) {
  if (!location) return Promise.resolve(undefined);
  return new Promise(resolve => {
    let request;
    const timer = setTimeout(() => { request?.destroy(); resolve(undefined); }, 1500);
    const finish = model => { clearTimeout(timer); resolve(model); };
    request = http.get(location, response => {
      if (response.statusCode !== 200) { response.destroy(); finish(); return; }
      let body = '';
      let bytes = 0;
      response.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > 65536) { response.destroy(); finish(); return; }
        body += chunk.toString('utf8');
      });
      response.on('end', () => finish(descriptionModel(body)));
      response.on('error', () => finish());
    });
    request.on('error', () => finish());
  });
}

async function discoverCameras({ timeout = 12000 } = {}) {
  const interfaces = [...new Set(Object.values(networkInterfaces()).flat()
    .filter(info => info && info.family === 'IPv4' && !info.internal)
    .map(info => info.address))];
  const sockets = [];
  const found = new Map();
  let listening = 0;
  const receive = (message, remote) => {
    const camera = parseAnnouncement(message, remote.address);
    if (!camera) return;
    if (!found.has(camera.address) || camera.location) found.set(camera.address, camera);
  };

  function openSocket(bindPort, address, ready) {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sockets.push(socket);
    socket.on('error', () => { try { socket.close(); } catch {} });
    socket.on('message', receive);
    socket.bind(bindPort, address, () => {
      listening++;
      ready(socket);
    });
  }

  // Receive unsolicited Canon advertisements on all local interfaces.
  openSocket(port, '0.0.0.0', socket => {
    for (const address of interfaces) {
      try { socket.addMembership(group, address); } catch {}
    }
  });
  // Send SSDP searches separately from each local IPv4 interface.
  for (const address of interfaces) {
    openSocket(0, address, socket => {
      try {
        socket.setMulticastInterface(address);
        socket.setMulticastTTL(1);
        for (const target of [service, 'ssdp:all']) {
          const message = Buffer.from([
            'M-SEARCH * HTTP/1.1', `HOST: ${group}:${port}`,
            'MAN: "ssdp:discover"', 'MX: 2', `ST: ${target}`, '', '',
          ].join('\r\n'));
          socket.send(message, port, group, () => {});
        }
      } catch {}
    });
  }
  await new Promise(resolve => setTimeout(resolve, timeout));
  for (const socket of sockets) { try { socket.close(); } catch {} }
  if (listening === 0) throw new Error('Could not open network discovery sockets.');
  return Promise.all([...found.values()].map(async ({ address, location }) => ({
    address, model: await fetchModel(location) ?? 'Canon EOS camera',
  })));
}

module.exports = { discoverCameras, parseAnnouncement, descriptionModel };
