import type { TabPrivacySettings } from "../../shared/tab-privacy-api.js";
import { createAcceptLanguage } from "../browser-identity/browser-identity.js";

export function effectiveTabLanguages(
  privacy: TabPrivacySettings
): string[] {
  if (privacy.identity.languages.length > 0) {
    return [...privacy.identity.languages];
  }
  if (privacy.identity.locale) {
    return createAcceptLanguage(privacy.identity.locale).split(",");
  }
  return [];
}

export function effectiveTabLocale(
  privacy: TabPrivacySettings
): string | null {
  return privacy.identity.locale ?? privacy.identity.languages[0] ?? null;
}

export function acceptLanguageForTab(
  privacy: TabPrivacySettings,
  fallback: string
): string {
  const languages = effectiveTabLanguages(privacy);
  return languages.length > 0 ? languages.join(",") : fallback;
}

export function buildPrivacyScript(
  privacy: TabPrivacySettings,
  webRtcProtected: boolean
): string {
  const languages = effectiveTabLanguages(privacy);
  const fingerprint =
    privacy.fingerprint.enabled && privacy.fingerprint.seed
      ? privacy.fingerprint
      : null;
  if (languages.length === 0 && !webRtcProtected && !fingerprint) {
    return "";
  }

  const parts: string[] = [];
  if (languages.length > 0) {
    parts.push(`
      (() => {
        const languages = ${JSON.stringify(languages)};
        try {
          if (typeof navigator !== "undefined") {
            const prototype = Object.getPrototypeOf(navigator);
            if (prototype) {
              Object.defineProperty(prototype, "language", {
                get: () => languages[0],
                configurable: true
              });
              Object.defineProperty(prototype, "languages", {
                get: () => languages.slice(),
                configurable: true
              });
            }
          }
        } catch {}
      })();
    `);
  }
  if (webRtcProtected) {
    parts.push(`
      (() => {
        try {
          const blocked = function RTCPeerConnection() {
            throw new Error("WebRTC disabled");
          };
          for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"]) {
            if (typeof globalThis[name] !== "undefined") {
              Object.defineProperty(globalThis, name, {
                value: blocked,
                configurable: true,
                writable: true
              });
            }
          }
        } catch {}
      })();
    `);
  }
  if (fingerprint) {
    parts.push(buildFingerprintScript(fingerprint.seed));
  }
  return parts.join("\n");
}

function buildFingerprintScript(seed: string): string {
  const words = seedWords(seed);
  const gpuPairs = [
    [
      "Google Inc. (Intel)",
      "ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)"
    ],
    [
      "Google Inc. (NVIDIA)",
      "ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 SUPER Direct3D11 vs_5_0 ps_5_0, D3D11)"
    ],
    [
      "Google Inc. (AMD)",
      "ANGLE (AMD, AMD Radeon RX 580 Direct3D11 vs_5_0 ps_5_0, D3D11)"
    ]
  ];
  const gpu = gpuPairs[words[2] % gpuPairs.length] ?? gpuPairs[0];
  return `
    (() => {
      const seed = ${JSON.stringify(words)};
      const canvasDelta = (seed[1] & 1) === 0 ? 1 : -1;
      const canvasChannel = seed[2] % 3;
      const webglDelta = (seed[3] & 1) === 0 ? 1 : -1;
      const audioDelta = Math.fround((seed[1] & 1) === 0 ? 1e-5 : -1e-5);
      const gpuVendor = ${JSON.stringify(gpu[0])};
      const gpuRenderer = ${JSON.stringify(gpu[1])};

      function mutateImageData(data) {
        if (!data || data.length < 4) return;
        const pixels = Math.floor(data.length / 4);
        const index = (seed[0] % pixels) * 4 + canvasChannel;
        data[index] = (data[index] + canvasDelta + 256) & 255;
      }

      function makeCanvasMutator(originalGetContext, originalGetImageData, originalPutImageData) {
        return (canvas) => {
          if (!canvas || !canvas.width || !canvas.height) return () => {};
          let context;
          try {
            context = originalGetContext.call(canvas, "2d");
          } catch {
            return () => {};
          }
          if (!context) return () => {};
          const x = seed[0] % canvas.width;
          const y = seed[1] % canvas.height;
          try {
            const image = originalGetImageData.call(context, x, y, 1, 1);
            const original = image.data.slice();
            image.data[canvasChannel] = (image.data[canvasChannel] + canvasDelta + 256) & 255;
            originalPutImageData.call(context, image, x, y);
            return () => {
              try {
                image.data.set(original);
                originalPutImageData.call(context, image, x, y);
              } catch {}
            };
          } catch {
            return () => {};
          }
        };
      }

      if (typeof HTMLCanvasElement !== "undefined" && typeof CanvasRenderingContext2D !== "undefined") {
        const htmlPrototype = HTMLCanvasElement.prototype;
        const contextPrototype = CanvasRenderingContext2D.prototype;
        const originalGetContext = htmlPrototype.getContext;
        const originalGetImageData = contextPrototype.getImageData;
        const originalPutImageData = contextPrototype.putImageData;
        const originalToDataURL = htmlPrototype.toDataURL;
        const originalToBlob = htmlPrototype.toBlob;
        const mutateCanvas = makeCanvasMutator(
          originalGetContext,
          originalGetImageData,
          originalPutImageData
        );
        contextPrototype.getImageData = function (...args) {
          const image = originalGetImageData.apply(this, args);
          mutateImageData(image.data);
          return image;
        };
        htmlPrototype.toDataURL = function (...args) {
          const restore = mutateCanvas(this);
          try {
            return originalToDataURL.apply(this, args);
          } finally {
            restore();
          }
        };
        htmlPrototype.toBlob = function (callback, ...args) {
          const restore = mutateCanvas(this);
          let restored = false;
          const restoreOnce = () => {
            if (restored) return;
            restored = true;
            restore();
          };
          try {
            return originalToBlob.call(this, (blob) => {
              restoreOnce();
              callback(blob);
            }, ...args);
          } catch (error) {
            restoreOnce();
            throw error;
          }
        };
      }

      if (
        typeof OffscreenCanvas !== "undefined" &&
        typeof OffscreenCanvasRenderingContext2D !== "undefined"
      ) {
        const canvasPrototype = OffscreenCanvas.prototype;
        const contextPrototype = OffscreenCanvasRenderingContext2D.prototype;
        const originalGetContext = canvasPrototype.getContext;
        const originalGetImageData = contextPrototype.getImageData;
        const originalPutImageData = contextPrototype.putImageData;
        const originalConvertToBlob = canvasPrototype.convertToBlob;
        const mutateCanvas = makeCanvasMutator(
          originalGetContext,
          originalGetImageData,
          originalPutImageData
        );
        contextPrototype.getImageData = function (...args) {
          const image = originalGetImageData.apply(this, args);
          mutateImageData(image.data);
          return image;
        };
        if (originalConvertToBlob) {
          canvasPrototype.convertToBlob = function (...args) {
            const restore = mutateCanvas(this);
            let restored = false;
            const restoreOnce = () => {
              if (restored) return;
              restored = true;
              restore();
            };
            return originalConvertToBlob.apply(this, args).then(
              (blob) => {
                restoreOnce();
                return blob;
              },
              (error) => {
                restoreOnce();
                throw error;
              }
            );
          };
        }
      }

      function patchWebGL(prototype) {
        if (!prototype) return;
        const originalGetParameter = prototype.getParameter;
        const originalReadPixels = prototype.readPixels;
        if (originalGetParameter) {
          prototype.getParameter = function (parameter) {
            if (parameter === 37445) return gpuVendor;
            if (parameter === 37446) return gpuRenderer;
            return originalGetParameter.apply(this, arguments);
          };
        }
        if (originalReadPixels) {
          prototype.readPixels = function (...args) {
            const result = originalReadPixels.apply(this, args);
            const pixels = args[6];
            if (
              pixels instanceof Uint8Array &&
              args[4] === this.RGBA &&
              args[5] === this.UNSIGNED_BYTE &&
              pixels.length > 0
            ) {
              const index = seed[3] % pixels.length;
              pixels[index] = (pixels[index] + webglDelta + 256) & 255;
            }
            return result;
          };
        }
      }
      patchWebGL(globalThis.WebGLRenderingContext?.prototype);
      patchWebGL(globalThis.WebGL2RenderingContext?.prototype);

      const audioOffsets = seed.map((value) => value >>> 0);
      function mutateAudioBuffer(buffer) {
        if (!buffer || typeof buffer.numberOfChannels !== "number") return;
        for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
          try {
            const data = buffer.getChannelData(channel);
            if (data && data.length > 0) {
              const index = audioOffsets[channel % audioOffsets.length] % data.length;
              data[index] = Math.fround(data[index] + audioDelta);
            }
          } catch {}
        }
      }

      const OfflineContext =
        globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
      if (OfflineContext?.prototype?.startRendering) {
        const originalStartRendering = OfflineContext.prototype.startRendering;
        OfflineContext.prototype.startRendering = function () {
          return originalStartRendering.apply(this, arguments).then((buffer) => {
            mutateAudioBuffer(buffer);
            return buffer;
          });
        };
      }
      if (typeof AnalyserNode !== "undefined") {
        for (const method of ["getFloatFrequencyData", "getByteFrequencyData"]) {
          const original = AnalyserNode.prototype[method];
          if (!original) continue;
          AnalyserNode.prototype[method] = function (array) {
            const result = original.call(this, array);
            if (array && array.length > 0) {
              const index = audioOffsets[0] % array.length;
              if (array instanceof Float32Array) {
                array[index] = Math.fround(array[index] + audioDelta);
              } else if (array instanceof Uint8Array) {
                array[index] = (array[index] + webglDelta + 256) & 255;
              }
            }
            return result;
          };
        }
      }

    })();
  `;
}

function seedWords(seed: string): number[] {
  const words: number[] = [];
  for (let index = 0; index < 4; index += 1) {
    words.push(Number.parseInt(seed.slice(index * 8, index * 8 + 8).padEnd(8, "0"), 16) >>> 0);
  }
  return words;
}
