// What a rule says about the app. A fault fails the gate; a warning and a note are printed and do not.

export const fault = text => ({ level: 'fault', text });
export const warning = text => ({ level: 'warning', text });
export const note = text => ({ level: 'note', text });

export const isFault = finding => finding.level === 'fault';
