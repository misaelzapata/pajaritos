// Download settings after the first screen paints. Only a visit to the tab initializes its controls.
let settingsModule;
function readSettings() {
  return (settingsModule ||= import("./settings-screen.js").catch((error) => {
    settingsModule = null;
    throw error;
  }));
}
export const settingsPanel = {
  importModule: readSettings,
  initialize: (screen) => screen.initSettingsScreen(),
};

export function renderFinderList() {
  return settingsPanel.current?.renderFinderList();
}
export function renderDownloadProgress(finder) {
  settingsPanel.current?.renderDownloadProgress(finder);
}
export function renderIgnoredSpots() {
  settingsPanel.current?.renderIgnoredSpots();
}
export function renderSlowMotionNotice() {
  settingsPanel.current?.renderSlowMotionNotice();
}
export function isDeviceTestRunning() {
  return settingsPanel.current?.deviceTestRunning();
}
