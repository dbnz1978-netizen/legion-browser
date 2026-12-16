import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const PRELOAD_PATH = join(__dirname, "../preload/index.js");
export const MODULE_PRELOAD_PATH = join(__dirname, "../preload/module.js");
export const APPROVAL_PRELOAD_PATH = join(__dirname, "../preload/approval.js");
export const PAGE_PRELOAD_PATH = join(__dirname, "../preload/saved-tabs.js");
export const CHROME_PAGE_PATH = join(__dirname, "../renderer/chrome/index.html");
export const START_PAGE_PATH = join(__dirname, "../renderer/start/index.html");
export const HOME_PAGE_PATH = join(__dirname, "../renderer/saved-tabs/index.html");
export const BROWSER_BOOTSTRAP_PAGE_PATH = join(
  __dirname,
  "../renderer/browser-identity/bootstrap.html"
);
export const SETTINGS_PAGE_PATH = join(__dirname, "../renderer/settings/index.html");
export const SIDE_PANEL_PAGE_PATH = join(__dirname, "../renderer/sidepanel/index.html");
export const APPROVAL_PAGE_PATH = join(__dirname, "../renderer/approval/index.html");
export const SKILLS_DIR = join(__dirname, "../skills");
export const SITE_TEMPLATES_DIR = join(__dirname, "../site-templates");
export const BUNDLED_MODULES_DIR = join(__dirname, "../modules");
export const START_PAGE_URL = pathToFileURL(START_PAGE_PATH).href;
export const HOME_PAGE_URL = pathToFileURL(HOME_PAGE_PATH).href;
export const BROWSER_BOOTSTRAP_PAGE_URL = pathToFileURL(
  BROWSER_BOOTSTRAP_PAGE_PATH
).href;
