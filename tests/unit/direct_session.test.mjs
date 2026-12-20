// The direct mode's session (app/js/multivista/transport/direct-session.js): from the QR's address, UDP port and
// fingerprint and the phone's own offer, the phone writes the computer's answer, with the computer's ICE credentials
// made of the prefix and the phone's own password (multivista/internal/direct/credentials.go reads them back).
//
//   node --test tests/unit/*.test.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';
import './app_modules.mjs';

const { UFRAG_PREFIX, computerAnswer, fingerprintForSession } = await import(
  '../../app/js/multivista/transport/direct-session.js'
);
const digest = crypto.createHash('sha256').update('a certificate').digest();
const home = { address: '192.168.1.37', udpPort: 8793, fingerprint: digest.toString('base64url') };
const OFFER = ['v=0', 'o=- 4611 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 1',
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0', 'a=ice-ufrag:Zq3d',
  'a=ice-pwd:Kf3uQ8x0vTz1yLmN5pRs7wBc', 'a=fingerprint:sha-256 00:11', 'a=setup:actpass', 'a=mid:1',
  'a=sctp-port:5000', ''].join('\r\n');

test("the QR's fingerprint is written as a session description writes it", () => {
  const written = fingerprintForSession(home.fingerprint);
  assert.equal(written, [...digest].map((byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join(':'));
});

test("the computer's answer is an ICE-lite peer at the QR's address, with the phone's password in its name", () => {
  const ufrag = UFRAG_PREFIX + 'Kf3uQ8x0vTz1yLmN5pRs7wBc';
  assert.equal(computerAnswer(OFFER, home), [
    'v=0', 'o=- 0 0 IN IP4 192.168.1.37', 's=-', 't=0 0', 'a=ice-lite',
    'm=application 8793 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 192.168.1.37', 'a=mid:1',
    'a=ice-options:ice2', 'a=ice-ufrag:' + ufrag, 'a=ice-pwd:' + ufrag,
    'a=fingerprint:sha-256 ' + fingerprintForSession(home.fingerprint), 'a=setup:passive', 'a=sctp-port:5000',
    'a=max-message-size:16384', 'a=candidate:1 1 UDP 1 192.168.1.37 8793 typ host', 'a=end-of-candidates', '',
  ].join('\r\n'));
});

test('an offer whose password the computer could not take is not answered', () => {
  assert.equal(computerAnswer(OFFER.replace(/a=ice-pwd:.*\r\n/, ''), home), null);
  assert.equal(computerAnswer(OFFER.replace('Kf3uQ8x0vTz1yLmN5pRs7wBc', 'x'.repeat(238)), home), null);
});
