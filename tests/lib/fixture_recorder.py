"""Deliver fragments of a fixture when the test browser has no MediaRecorder."""

FIXTURE_RECORDER = r"""fixture => {
  if (window.MediaRecorder) return;
  let pieces = null;
  const load = () => pieces || (pieces = fetch(fixture).then(r => r.arrayBuffer()).then(f => {
    const v = new DataView(f), out = []; let p = 0, pieceStart = 0;
    while (p + 8 <= f.byteLength) { const s = v.getUint32(p), t = String.fromCharCode(...new Uint8Array(f, p + 4, 4));
      if (t === 'moof' && p > pieceStart) { out.push(f.slice(pieceStart, p)); pieceStart = p; } if (s < 8) break; p += s; }
    out.push(f.slice(pieceStart)); return out; }));
  class IphoneRecorder extends EventTarget {
    constructor(stream, o){ super(); this.stream = stream; this.mimeType = 'video/mp4'; this.state = 'inactive';
      this.videoBitsPerSecond = (o && o.videoBitsPerSecond) || 0; this.ondataavailable = this.onstop = this.onerror = this.onstart = null; }
    static isTypeSupported(t){ return /^video\/mp4/.test(t); }
    _deliver(buf){ const e = new Event('dataavailable'); e.data = new Blob([buf], {type: 'video/mp4'}); if (this.ondataavailable) this.ondataavailable(e); this.dispatchEvent(e); }
    start(ms){ if (this.state !== 'inactive') throw new DOMException('', 'InvalidStateError'); this.state = 'recording'; this.k = 0;
      load().then(P => { this.P = P; if (this.state !== 'recording') return;
        this.iv = setInterval(() => { if (this.k < P.length) this._deliver(P[this.k++]); }, ms || 1000); }); }
    stop(){ if (this.state === 'inactive') return; this.state = 'inactive'; clearInterval(this.iv);
      setTimeout(() => { if (this.P && this.k < this.P.length) this._deliver(this.P[this.k++]); const e = new Event('stop');
        if (this.onstop) this.onstop(e); this.dispatchEvent(e); }, 30); }
    requestData(){} pause(){} resume(){}
  }
  window.MediaRecorder = IphoneRecorder;
}"""
