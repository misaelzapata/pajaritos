// The connection modes this build carries: the ways a phone reaches the home computer.
// casa (paid builds only): the app is opened from the computer itself at the home's public name, which only ever
// points at a private address, and asks it on the same origin.
// direct (every build): the app is opened from the public site and asks the computer over a data channel, whose
// address and certificate the computer's QR gives.
// One web build serves both engine builds: the casa mode's host is only ever opened from a paid engine
// (multivista/cmd/multivista/connection_modes.go), so the open build's engines never meet it. Every other module asks
// this one, so nothing else in the app knows the casa mode's address.
export const CONNECTION_MODES = {
  casa: { host: /^[a-z2-7]{12}\.pajaritos\.casa$/, joinPage: { host: "pajaritos.casa", path: "/j" } },
  direct: {},
};
