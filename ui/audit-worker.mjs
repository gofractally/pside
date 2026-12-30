// Register before awaiting the Wasm reader in app-plan. Otherwise a browser
// can dispatch the first batch while the module is still initializing.
const rules = import("./ai-audit.mjs");
self.onmessage = ({data}) => {
  rules.then(({reviewFiles}) => {
    self.postMessage(data.project ? reviewFiles(data.project, 10000) : reviewFiles(data));
  }).catch(error => {
    // The host handles worker errors by running the same local rules.
    setTimeout(() => { throw error; }, 0);
  });
};
