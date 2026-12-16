import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  createAcceptLanguage,
  createBrowserIdentity,
  createChromeUserAgent
} = require("../dist/main/browser-identity/browser-identity.js");

test("Chrome UA strips Electron and app identity", () => {
  const ua = createChromeUserAgent("156.0.8078.129");
  assert.equal(
    ua,
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
      "(KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36"
  );
  assert.equal(ua.includes("Electron"), false);
  assert.equal(ua.includes("ЛЕГИОН"), false);
  assert.equal(ua.includes("LEGION"), false);
});

test("Accept-Language is Chrome-shaped and matches the primary locale", () => {
  assert.equal(
    createAcceptLanguage("ru", "RU"),
    "ru-RU,ru,en-US,en"
  );
  assert.equal(createAcceptLanguage("en-US", "US"), "en-US,en");
  assert.equal(createAcceptLanguage("de", "DE"), "de-DE,de,en-US,en");
});

test("browser identity adds Google Chrome and removes Electron brands", () => {
  const identity = createBrowserIdentity({
    chromeVersion: "156.0.8078.129",
    locale: "ru",
    countryCode: "RU",
    snapshot: {
      brands: [
        { brand: "Not:A-Brand", version: "8" },
        { brand: "Chromium", version: "156" },
        { brand: "Electron", version: "45" }
      ],
      fullVersionList: [
        { brand: "Not:A-Brand", version: "8.0.0.0" },
        { brand: "Chromium", version: "156.0.8078.129" },
        { brand: "Electron", version: "45.6.1" }
      ],
      platform: "Windows",
      platformVersion: "10.0.0",
      architecture: "x86",
      bitness: "64",
      model: "",
      mobile: false,
      wow64: false
    }
  });

  assert.equal(identity.userAgent.includes("Electron"), false);
  assert.equal(identity.userAgent.includes("ЛЕГИОН"), false);
  assert.equal(identity.acceptLanguage, "ru-RU,ru,en-US,en");
  assert.deepEqual(identity.metadata.brands, [
    { brand: "Not:A-Brand", version: "8" },
    { brand: "Google Chrome", version: "156" },
    { brand: "Chromium", version: "156" }
  ]);
  assert.deepEqual(identity.metadata.fullVersionList, [
    { brand: "Not:A-Brand", version: "8.0.0.0" },
    { brand: "Google Chrome", version: "156.0.8078.129" },
    { brand: "Chromium", version: "156.0.8078.129" }
  ]);
  assert.equal(identity.metadata.fullVersion, "156.0.8078.129");
  assert.equal(identity.metadata.platform, "Windows");
  assert.equal(identity.metadata.platformVersion, "10.0.0");
  assert.equal(identity.metadata.architecture, "x86");
  assert.equal(identity.metadata.bitness, "64");
  assert.equal(identity.metadata.model, "");
  assert.equal(identity.metadata.mobile, false);
  assert.equal(identity.metadata.wow64, false);
  assert.equal(JSON.stringify(identity.metadata).includes("Electron"), false);
});

test("browser identity has consistent fallback metadata", () => {
  const identity = createBrowserIdentity({
    chromeVersion: "156.0.8078.129",
    locale: "ru",
    countryCode: "RU"
  });

  assert.equal(identity.userAgent.includes("Electron"), false);
  assert.ok(
    identity.metadata.brands.some((brand) => brand.brand === "Google Chrome")
  );
  assert.ok(
    identity.metadata.brands.some((brand) => brand.brand === "Chromium")
  );
  assert.equal(identity.metadata.platform, "Windows");
  assert.equal(identity.metadata.architecture, "x86");
  assert.equal(identity.metadata.bitness, "64");
  assert.equal(identity.metadata.mobile, false);
  assert.equal(identity.metadata.wow64, false);
});
