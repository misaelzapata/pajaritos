// Deferred photo identification panel.
export const identifyPanel = {
  importModule: () => import("./identify.js"),
  initialize: (screen) => screen.initIdentify(),
};
