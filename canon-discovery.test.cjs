const test = require('node:test');
const assert = require('node:assert/strict');
const { parseAnnouncement, descriptionModel } = require('./canon-discovery.cjs');

const address = '192.0.2.10';
const service = 'urn:schemas-canon-com:service:ICPO-WFTEOSSystemService:1';
const location = `http://${address}:49152/upnp/CameraDevDesc.xml`;

test('discovers Canon advertisements and SSDP search replies', () => {
  const notify = `NOTIFY * HTTP/1.1\r\nNT: ${service}\r\nNTS: ssdp:alive\r\nLocation: ${location}\r\n`;
  const reply = `HTTP/1.1 200 OK\r\nST: ${service}\r\nLOCATION: ${location}\r\n`;
  assert.deepEqual(parseAnnouncement(notify, address), { address, location });
  assert.deepEqual(parseAnnouncement(reply, address), { address, location });
  assert.equal(parseAnnouncement(notify.replace('alive', 'byebye'), address), undefined);
  assert.equal(parseAnnouncement(reply.replace(service, 'upnp:rootdevice'), address), undefined);
  assert.equal(parseAnnouncement(reply.replace(location, 'http://192.0.2.99/'), address).location, undefined);
});

test('reads an advertised model name without requiring it', () => {
  assert.equal(descriptionModel('<device><modelName>Canon EOS Rebel T7i</modelName></device>'), 'Canon EOS Rebel T7i');
  assert.equal(descriptionModel('<device/>'), undefined);
});
