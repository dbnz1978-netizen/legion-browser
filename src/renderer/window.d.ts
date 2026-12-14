import type { BrowserApi } from "../shared/browser-api.js";

declare global {
  interface Window {
    legion: BrowserApi;
  }
}

export {};
