// Resolves when the page has stopped changing: its fonts and pictures are loaded, nothing in the document has
// changed for `quietMs`, and every transition under way has been taken to its end.
// It stops waiting after `patienceMs`: a page that is watching the camera never stops changing.
async ({quietMs, patienceMs}) => {
  const deadline = performance.now() + patienceMs;
  const left = () => Math.max(0, deadline - performance.now());
  const withinPatience = waiting => Promise.race([waiting, new Promise(resolve => setTimeout(resolve, left()))]);
  await withinPatience(document.fonts.ready);
  await withinPatience(Promise.all([...document.images].filter(image => !image.complete).map(image =>
    new Promise(resolve => {
      image.addEventListener('load', resolve, {once: true});
      image.addEventListener('error', resolve, {once: true});
    }))));
  await new Promise(resolve => {
    let timer = 0;
    const observer = new MutationObserver(startOver);
    function startOver() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        observer.disconnect();
        resolve();
      }, Math.min(quietMs, left()));
    }
    observer.observe(document.documentElement, {subtree: true, childList: true, attributes: true, characterData: true});
    startOver();
  });
  for (const animation of document.getAnimations()) {
    try {
      animation.finish();
    } catch (endless) {
      animation.pause();
    }
  }
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}
