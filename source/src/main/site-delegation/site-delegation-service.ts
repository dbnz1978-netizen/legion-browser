import type { PageAutomationService } from "../browser-automation/page-automation-service.js";
import type { TabManager } from "../tabs/tab-manager.js";
import {
  SiteDelegationError,
  type SiteProfile,
  type SiteProfileSummary
} from "./site-profile.js";
import type { SiteRegistry, SiteSkillResult } from "./site-registry.js";

export interface SiteAskOptions {
  callerTabId: string;
  tabId?: string;
  profile?: string;
  message: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface SiteAskResult {
  profileId: string;
  tabId: string;
  answer: string;
  elapsedMs: number;
}

export interface SiteSkillOptions {
  callerTabId: string;
  tabId?: string;
  profile?: string;
  signal?: AbortSignal;
}

interface LoadedProfile {
  recordId: string;
  profile: SiteProfile;
}

interface AnswerState {
  count: number;
  text: string;
  generating: boolean;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      new SiteDelegationError("CANCELLED", "Действие отменено.")
    );
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new SiteDelegationError("CANCELLED", "Действие отменено."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export class SiteDelegationService {
  private readonly tabs: TabManager;
  private readonly page: PageAutomationService;
  private readonly registry: SiteRegistry;

  constructor(options: {
    tabs: TabManager;
    page: PageAutomationService;
    registry: SiteRegistry;
  }) {
    this.tabs = options.tabs;
    this.page = options.page;
    this.registry = options.registry;
  }

  async listProfiles(): Promise<SiteProfileSummary[]> {
    return this.registry.listProfiles();
  }

  async skill(options: SiteSkillOptions): Promise<SiteSkillResult> {
    if (options.signal?.aborted) {
      throw new SiteDelegationError("CANCELLED", "Действие отменено.");
    }
    const profiles = await this.loadProfiles();
    if (profiles.length === 0) {
      throw new SiteDelegationError(
        "SITE_PROFILE_NOT_FOUND",
        "В каталоге data/sites нет профилей сайтов."
      );
    }
    let entry: LoadedProfile | undefined;
    if (options.profile) {
      const key = options.profile.trim().toLowerCase();
      entry = profiles.find(
        ({ profile, recordId }) =>
          profile.id.toLowerCase() === key ||
          recordId.toLowerCase() === key
      );
      if (!entry) {
        throw new SiteDelegationError(
          "SITE_PROFILE_NOT_FOUND",
          `Профиль «${options.profile}» не найден. Доступны: ${profiles
            .map(({ profile }) => profile.id)
            .join(", ")}.`
        );
      }
    }
    if (!entry) {
      const tabsState = this.tabs.getState();
      const target = options.tabId
        ? tabsState.tabs.find((tab) => tab.id === options.tabId)
        : tabsState.tabs.find((tab) => tab.id === options.callerTabId);
      if (options.tabId && !target) {
        throw new SiteDelegationError(
          "SITE_TAB_NOT_FOUND",
          `Вкладка ${options.tabId} не найдена.`
        );
      }
      if (target) {
        entry = profiles.find(({ profile }) =>
          this.matchesUrl(target.url ?? "", profile)
        );
      }
    }
    if (!entry) {
      throw new SiteDelegationError(
        "SITE_PROFILE_NOT_FOUND",
        `Профиль не определён. Доступны: ${profiles
          .map(({ profile }) => profile.id)
          .join(", ")}. Укажите profile.`
      );
    }
    return this.registry.skill(entry.recordId);
  }

  async ask(options: SiteAskOptions): Promise<SiteAskResult> {
    const startedAt = Date.now();
    const profiles = await this.loadProfiles();
    if (profiles.length === 0) {
      throw new SiteDelegationError(
        "SITE_PROFILE_NOT_FOUND",
        "В каталоге data/sites нет профилей сайтов."
      );
    }
    const tabsState = this.tabs.getState();
    const tabs = tabsState.tabs;
    let profileEntry: LoadedProfile | undefined;
    if (options.profile) {
      const key = options.profile.trim().toLowerCase();
      profileEntry = profiles.find(
        (entry) =>
          entry.profile.id.toLowerCase() === key ||
          entry.recordId.toLowerCase() === key
      );
      if (!profileEntry) {
        throw new SiteDelegationError(
          "SITE_PROFILE_NOT_FOUND",
          `Профиль «${options.profile}» не найден. Доступны: ${profiles
            .map((entry) => entry.profile.id)
            .join(", ")}.`
        );
      }
    }
    let target = options.tabId
      ? tabs.find((tab) => tab.id === options.tabId)
      : undefined;
    if (options.tabId && !target) {
      throw new SiteDelegationError(
        "SITE_TAB_NOT_FOUND",
        `Вкладка ${options.tabId} не найдена.`
      );
    }
    if (target) {
      const matched =
        profileEntry ??
        profiles.find((entry) =>
          this.matchesUrl(target?.url ?? "", entry.profile)
        );
      if (!matched) {
        throw new SiteDelegationError(
          "SITE_PROFILE_NOT_FOUND",
          `Для вкладки ${target.id} нет профиля сайта. Доступны: ${profiles
            .map((entry) => entry.profile.id)
            .join(", ")}.`
        );
      }
      if (!this.matchesUrl(target.url ?? "", matched.profile)) {
        throw new SiteDelegationError(
          "SITE_PROFILE_MISMATCH",
          `Вкладка ${target.id} не соответствует профилю ${matched.profile.id}.`
        );
      }
      profileEntry = matched;
    } else {
      const caller = tabs.find((tab) => tab.id === options.callerTabId);
      if (profileEntry) {
        target =
          caller && this.matchesUrl(caller.url ?? "", profileEntry.profile)
            ? caller
            : tabs.find((tab) =>
                this.matchesUrl(tab.url ?? "", profileEntry?.profile as SiteProfile)
              );
      } else {
        if (caller) {
          const callerProfile = profiles.find((entry) =>
            this.matchesUrl(caller.url ?? "", entry.profile)
          );
          if (callerProfile) {
            profileEntry = callerProfile;
            target = caller;
          }
        }
        if (!target) {
          for (const tab of tabs) {
            const match = profiles.find((entry) =>
              this.matchesUrl(tab.url ?? "", entry.profile)
            );
            if (match) {
              profileEntry = match;
              target = tab;
              break;
            }
          }
        }
      }
    }
    if (!target || !profileEntry) {
      throw new SiteDelegationError(
        "SITE_PROFILE_NOT_FOUND",
        `Не найдена вкладка с известным бесплатным чатом. Профили: ${profiles
          .map((entry) => entry.profile.id)
          .join(", ")}.`
      );
    }
    if (tabsState.activeTabId !== target.id) {
      await this.tabs.activateTab(target.id);
      await sleep(200, options.signal);
    }
    const timeoutMs = clamp(
      options.timeoutMs ?? profileEntry.profile.timeoutMs ?? 60_000,
      1_000,
      300_000
    );
    const answer = await this.askProfile(
      profileEntry.profile,
      target.id,
      options.message,
      timeoutMs,
      options.signal
    );
    return {
      profileId: profileEntry.profile.id,
      tabId: target.id,
      answer,
      elapsedMs: Date.now() - startedAt
    };
  }

  private async loadProfiles(): Promise<LoadedProfile[]> {
    const sites = await this.registry.loadProfiles();
    return sites.map(({ folder, profile }) => ({
      recordId: folder,
      profile
    }));
  }

  private matchesUrl(url: string, profile: SiteProfile): boolean {
    let host: string;
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      return false;
    }
    return profile.domains.some(
      (domain) => host === domain || host.endsWith(`.${domain}`)
    );
  }

  private async askProfile(
    profile: SiteProfile,
    tabId: string,
    message: string,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    const input = await this.findInput(profile, tabId, deadline, signal);
    const baseline = await this.waitForIdle(profile, tabId, signal);
    await this.page.typeText({
      tabId,
      ref: input.ref,
      text: message,
      clear: true,
      submit: false,
      signal
    });
    if (profile.send.type === "click") {
      const send = await this.findElement(
        profile.send.selectors ?? [],
        tabId,
        Math.min(deadline, Date.now() + 10_000),
        signal,
        "Кнопка отправки не найдена."
      );
      await this.page.click({ tabId, ref: send.ref, signal });
    } else {
      await this.page.press({
        tabId,
        selector: input.selector,
        keys: profile.send.key ?? "Enter",
        signal
      });
    }
    const pollMs = clamp(profile.pollMs ?? 300, 50, 5_000);
    const stableMs = clamp(profile.stableMs ?? 1_000, 100, 30_000);
    let lastCandidate = "";
    let stableSince = 0;
    let lastError = "";
    while (Date.now() < deadline) {
      if (signal?.aborted) {
        throw new SiteDelegationError("CANCELLED", "Действие отменено.");
      }
      let state: AnswerState;
      try {
        state = await this.readAnswerState(profile, tabId, signal);
      } catch (error) {
        if (signal?.aborted) {
          throw new SiteDelegationError("CANCELLED", "Действие отменено.");
        }
        lastError = error instanceof Error ? error.message : String(error);
        await sleep(pollMs, signal);
        continue;
      }
      const newAnswer =
        state.count > baseline.count ||
        (state.text.length > 0 && state.text !== baseline.text);
      if (newAnswer && !state.generating && state.text.trim().length > 0) {
        if (state.text === lastCandidate) {
          if (stableSince === 0) stableSince = Date.now();
          if (Date.now() - stableSince >= stableMs) {
            return state.text.trim();
          }
        } else {
          lastCandidate = state.text;
          stableSince = Date.now();
        }
      } else {
        stableSince = 0;
        if (newAnswer && state.text) lastCandidate = state.text;
      }
      await sleep(pollMs, signal);
    }
    throw new SiteDelegationError(
      "SITE_TIMEOUT",
      `Ответ ${profile.id} не получен за ${timeoutMs} мс.${
        lastCandidate ? ` Частично: ${lastCandidate.slice(0, 300)}` : ""
      }${lastError ? ` (${lastError})` : ""}`
    );
  }

  private async waitForIdle(
    profile: SiteProfile,
    tabId: string,
    signal?: AbortSignal
  ): Promise<AnswerState> {
    if (!profile.generating) {
      return this.readAnswerState(profile, tabId, signal);
    }
    const deadline = Date.now() + 15_000;
    let state = await this.readAnswerState(profile, tabId, signal);
    while (state.generating && Date.now() < deadline) {
      await sleep(250, signal);
      state = await this.readAnswerState(profile, tabId, signal);
    }
    if (state.generating) {
      throw new SiteDelegationError(
        "SITE_BUSY",
        `Сайт ${profile.id} всё ещё генерирует предыдущий ответ.`
      );
    }
    return state;
  }

  private async findInput(
    profile: SiteProfile,
    tabId: string,
    deadline: number,
    signal?: AbortSignal
  ): Promise<{ ref: string; selector: string }> {
    let lastError = "";
    while (Date.now() < deadline) {
      for (const selector of profile.input.selectors) {
        try {
          const snapshot = await this.page.snapshot({
            tabId,
            selector,
            limit: 1,
            signal
          });
          const element = snapshot.elements[0];
          if (element) return { ref: element.ref, selector };
        } catch (error) {
          if (signal?.aborted) {
            throw new SiteDelegationError("CANCELLED", "Действие отменено.");
          }
          lastError = error instanceof Error ? error.message : String(error);
        }
      }
      await sleep(250, signal);
    }
    throw new SiteDelegationError(
      "SITE_INPUT_NOT_FOUND",
      `Поле ввода ${profile.id} не найдено.${lastError ? ` ${lastError}` : ""}`
    );
  }

  private async findElement(
    selectors: string[],
    tabId: string,
    deadline: number,
    signal: AbortSignal | undefined,
    message: string
  ): Promise<{ ref: string }> {
    while (Date.now() < deadline) {
      for (const selector of selectors) {
        const snapshot = await this.page.snapshot({
          tabId,
          selector,
          limit: 1,
          signal
        });
        const element = snapshot.elements[0];
        if (element) return { ref: element.ref };
      }
      await sleep(250, signal);
    }
    throw new SiteDelegationError("SITE_ELEMENT_NOT_FOUND", message);
  }

  private async readAnswerState(
    profile: SiteProfile,
    tabId: string,
    signal?: AbortSignal
  ): Promise<AnswerState> {
    const expression = this.answerStateExpression(profile);
    const result = await this.page.evaluate({
      tabId,
      expression,
      signal
    });
    const value = result.value;
    if (!value || typeof value !== "object") {
      return { count: 0, text: "", generating: false };
    }
    const state = value as Record<string, unknown>;
    return {
      count:
        typeof state.count === "number" && Number.isFinite(state.count)
          ? state.count
          : 0,
      text: typeof state.text === "string" ? state.text : "",
      generating: state.generating === true
    };
  }

  private answerStateExpression(profile: SiteProfile): string {
    const answerSelectors = JSON.stringify(profile.answer.selectors);
    const contentSelector = JSON.stringify(
      profile.answer.contentSelector ?? null
    );
    const generatingSelectors = JSON.stringify(
      profile.generating?.selectors ?? []
    );
    return `(() => {
      const pick = (selectors) => {
        for (const selector of selectors) {
          try {
            const list = Array.from(document.querySelectorAll(selector));
            if (list.length) return list;
          } catch {}
        }
        return [];
      };
      const answers = pick(${answerSelectors});
      const last = answers[answers.length - 1];
      const contentSelector = ${contentSelector};
      let content = last;
      if (last && contentSelector) {
        try { content = last.querySelector(contentSelector) || last; } catch { content = last; }
      }
      const generating = ${generatingSelectors}.some((selector) => {
        try { return Boolean(document.querySelector(selector)); } catch { return false; }
      });
      return {
        count: answers.length,
        text: content ? (content.innerText || content.textContent || "") : "",
        generating
      };
    })()`;
  }
}
