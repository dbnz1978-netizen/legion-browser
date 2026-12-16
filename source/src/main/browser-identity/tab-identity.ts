import type { WebContents } from "electron";
import {
  createBrowserIdentity,
  type BrowserIdentity,
  type NavigatorIdentitySnapshot
} from "./browser-identity.js";

const CHROME_OBJECT_SHIM = String.raw`
(() => {
  const chrome = window.chrome;
  if (!chrome) return;
  if (!chrome.loadTimes) {
    Object.defineProperty(chrome, "loadTimes", {
      value: function loadTimes() {
        return {
          requestTime: performance.timeOrigin / 1000,
          startLoadTime: performance.timeOrigin / 1000,
          commitLoadTime: performance.timeOrigin / 1000,
          finishDocumentLoadTime: 0,
          finishLoadTime: 0,
          firstPaintTime: 0,
          firstPaintAfterLoadTime: 0,
          navigationType: "Other",
          wasFetchedViaSpdy: false,
          wasNpnNegotiated: false,
          npnNegotiatedProtocol: "",
          wasAlternateProtocolAvailable: false,
          connectionInfo: "unknown"
        };
      },
      enumerable: true,
      configurable: true,
      writable: true
    });
  }
  if (!chrome.csi) {
    Object.defineProperty(chrome, "csi", {
      value: function csi() {
        return {
          startE: performance.timeOrigin,
          onloadT: 0,
          pageT: performance.now(),
          tran: 0
        };
      },
      enumerable: true,
      configurable: true,
      writable: true
    });
  }
  if (!chrome.app) {
    Object.defineProperty(chrome, "app", {
      value: {
        isInstalled: false,
        getDetails: function getDetails() { return null; },
        getIsInstalled: function getIsInstalled() { return false; },
        installState: function installState() { return "not_installed"; },
        runningState: function runningState() { return "cannot_run"; },
        InstallState: {
          DISABLED: "disabled",
          INSTALLED: "installed",
          NOT_INSTALLED: "not_installed"
        },
        RunningState: {
          CANNOT_RUN: "cannot_run",
          READY_TO_RUN: "ready_to_run",
          RUNNING: "running"
        }
      },
      enumerable: true,
      configurable: true,
      writable: true
    });
  }
})();
`;

export async function applyTabBrowserIdentity(
  contents: WebContents,
  baseIdentity: BrowserIdentity
): Promise<BrowserIdentity> {
  if (contents.isDestroyed()) throw new Error("Вкладка уже закрыта.");

  let snapshot: NavigatorIdentitySnapshot | undefined;
  try {
    snapshot = await queryNavigatorIdentity(contents);
  } catch {
    // The fallback identity below still removes Electron/app tokens.
  }

  const identity = createBrowserIdentity({
    chromeVersion: baseIdentity.chromeVersion,
    acceptLanguage: baseIdentity.acceptLanguage,
    snapshot
  });

  try {
    contents.setUserAgent(identity.userAgent);
  } catch {
    // The protocol-level override below is the primary mechanism.
  }

  const debuggerApi = contents.debugger;
  let attachedHere = false;
  try {
    if (!debuggerApi.isAttached()) {
      debuggerApi.attach("1.3");
      attachedHere = true;
    }
    await debuggerApi.sendCommand("Runtime.enable");
    await debuggerApi.sendCommand("Page.enable");
    await debuggerApi.sendCommand("Network.enable");
    await debuggerApi.sendCommand("Network.setUserAgentOverride", {
      userAgent: identity.userAgent,
      acceptLanguage: identity.acceptLanguage,
      platform: "Win32",
      userAgentMetadata: identity.metadata
    });
    await debuggerApi.sendCommand("Page.addScriptToEvaluateOnNewDocument", {
      source: CHROME_OBJECT_SHIM
    });
    return identity;
  } catch (error) {
    if (attachedHere && debuggerApi.isAttached()) {
      try {
        debuggerApi.detach();
      } catch {
        // The renderer may already be gone.
      }
    }
    throw error;
  }
}

async function queryNavigatorIdentity(
  contents: WebContents
): Promise<NavigatorIdentitySnapshot> {
  const result = await contents.executeJavaScript(`(async () => {
    const data = navigator.userAgentData;
    if (!data) return {};
    try {
      const high = await data.getHighEntropyValues([
        "architecture",
        "bitness",
        "brands",
        "fullVersionList",
        "mobile",
        "model",
        "platform",
        "platformVersion",
        "wow64"
      ]);
      return {
        brands: high.brands,
        fullVersionList: high.fullVersionList,
        platform: high.platform,
        platformVersion: high.platformVersion,
        architecture: high.architecture,
        model: high.model,
        mobile: high.mobile,
        bitness: high.bitness,
        wow64: high.wow64
      };
    } catch {
      return { brands: data.brands, platform: data.platform, mobile: data.mobile };
    }
  })()`);
  return (result ?? {}) as NavigatorIdentitySnapshot;
}
