// Keeps a page still between two measurements of it. Loaded after steady_environment.js, before the app's scripts.
(() => {
  // One answer for every draw. The eyes of the watch tab blink for 170 ms on a draw under 0.4: a style measured
  // in that moment differs from one measured a moment later, in the same copy.
  Math.random = () => 0.5;
  // The room the browser reports depends on what else the computer holds in that minute, and the app shows it.
  // WebKit may drop navigator.storage, and the stand-in with it, while nothing holds it
  if (navigator.storage) {
    window.__heldStorageManager = navigator.storage;
    navigator.storage.estimate = async () => ({quota: 64e9, usage: 8e6});
  }
})();
