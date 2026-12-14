import { BrowserService } from "../browser/browser-service.js";
import { HOME_URL, normalizeAddress } from "./address-normalizer.js";

export class NavigationService {
  constructor(private readonly browser: BrowserService) {}

  async navigate(address: string): Promise<void> {
    await this.browser.loadURL(normalizeAddress(address));
  }

  async goHome(): Promise<void> {
    await this.browser.loadURL(HOME_URL);
  }

  goBack(): void {
    this.browser.goBack();
  }

  goForward(): void {
    this.browser.goForward();
  }

  reload(): void {
    this.browser.reload();
  }
}
