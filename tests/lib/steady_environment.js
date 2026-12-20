// Makes two loads of one app see the same day and the same random names.
//
// The clock starts at window.__steadyStart (milliseconds) when the page loads and runs on from there, so texts
// that depend on the date are the same in every load while durations stay real. Math.random gives one fixed
// sequence, so a name the app draws at random (the device tag) is the same in every load.
(() => {
  const RealDate = Date;
  const shift = window.__steadyStart - RealDate.now();

  function SteadyDate(...parts) {
    if (!new.target) return new RealDate(RealDate.now() + shift).toString();
    return Reflect.construct(RealDate, parts.length ? parts : [RealDate.now() + shift], new.target);
  }
  SteadyDate.prototype = RealDate.prototype;
  SteadyDate.now = () => RealDate.now() + shift;
  SteadyDate.parse = RealDate.parse;
  SteadyDate.UTC = RealDate.UTC;
  window.Date = SteadyDate;

  // mulberry32: small, and the same numbers in every browser
  let state = 0x2f6e2b1;
  Math.random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
})();
