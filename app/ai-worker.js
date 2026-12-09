import { loadEngine } from "./engine.js";
const engine = loadEngine();
self.onmessage = async (e) => {
  try {
    self.postMessage({ id: e.data.id, cards: (await engine)(e.data.request) });
  } catch (error) {
    self.postMessage({ id: e.data.id, error: error.message });
  }
};
