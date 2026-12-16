import type { WebContents } from "electron";
import type { BrowserIdentity } from "../browser-identity/browser-identity.js";
import {
  emptyTabPrivacySettings,
  type TabPrivacySettings
} from "../../shared/tab-privacy-api.js";
import {
  acceptLanguageForTab,
  buildPrivacyScript,
  effectiveTabLocale
} from "./privacy-scripts.js";

const CDP_PROTOCOL = "1.3";

interface ChildSession {
  type: string;
  pageScriptId: string | null;
}

interface AttachedTargetParams {
  sessionId: string;
  targetInfo?: {
    type?: string;
    url?: string;
  };
}

export class TabPrivacyRuntime {
  private identity: BrowserIdentity | null = null;
  private privacy: TabPrivacySettings = emptyTabPrivacySettings();
  private documentScript = "";
  private mainScriptId: string | null = null;
  private readonly sessions = new Map<string, ChildSession>();
  private debuggerListenerInstalled = false;
  private autoAttachEnabled = false;
  private disposed = false;
  private queue: Promise<void> = Promise.resolve();

  private readonly handleDebuggerMessage = (
    _event: Electron.Event,
    method: string,
    params: Record<string, unknown>
  ): void => {
    if (method === "Target.attachedToTarget") {
      void this.handleAttachedTarget(params as unknown as AttachedTargetParams);
      return;
    }
    if (method === "Target.detachedFromTarget") {
      const sessionId = params.sessionId;
      if (typeof sessionId === "string") this.sessions.delete(sessionId);
    }
  };

  constructor(private readonly contents: WebContents) {}

  apply(
    identity: BrowserIdentity,
    privacy: TabPrivacySettings,
    webRtcProtected: boolean
  ): Promise<void> {
    const operation = this.queue.then(() =>
      this.applyNow(identity, privacy, webRtcProtected)
    );
    this.queue = operation.catch(() => undefined);
    return operation;
  }

  dispose(): void {
    this.disposed = true;
    if (this.debuggerListenerInstalled) {
      try {
        this.contents.debugger.off("message", this.handleDebuggerMessage);
      } catch {
        // The debugger may already be detached.
      }
      this.debuggerListenerInstalled = false;
    }
    this.sessions.clear();
    this.mainScriptId = null;
  }

  private async applyNow(
    identity: BrowserIdentity,
    privacy: TabPrivacySettings,
    webRtcProtected: boolean
  ): Promise<void> {
    if (this.disposed || this.contents.isDestroyed()) return;
    this.identity = identity;
    this.privacy = privacy;
    this.ensureDebugger();
    try {
      this.contents.setWebRTCIPHandlingPolicy(
        webRtcProtected ? "disable_non_proxied_udp" : "default"
      );
    } catch {
      // WebRTC policy is unavailable only on an already-closed tab.
    }

    const debuggerApi = this.contents.debugger;
    const acceptLanguage = acceptLanguageForTab(
      privacy,
      identity.acceptLanguage
    );
    await debuggerApi.sendCommand("Page.enable");
    await debuggerApi.sendCommand("Network.enable");
    await debuggerApi.sendCommand("Network.setUserAgentOverride", {
      userAgent: identity.userAgent,
      acceptLanguage,
      platform: "Win32",
      userAgentMetadata: identity.metadata
    });
    await this.applyLocaleAndTimezone(undefined);

    this.documentScript = buildPrivacyScript(privacy, webRtcProtected);
    await this.replaceMainScript();

    if (this.documentScript && !this.autoAttachEnabled) {
      await this.enableAutoAttach();
    }
    await this.refreshExistingFrameScripts();
  }

  private ensureDebugger(): void {
    const debuggerApi = this.contents.debugger;
    if (!debuggerApi.isAttached()) debuggerApi.attach(CDP_PROTOCOL);
  }

  private async applyLocaleAndTimezone(
    sessionId: string | undefined
  ): Promise<void> {
    const timezone = this.privacy.identity.timezone ?? "";
    const locale = effectiveTabLocale(this.privacy) ?? "";
    try {
      await this.contents.debugger.sendCommand(
        "Emulation.setTimezoneOverride",
        { timezoneId: timezone },
        sessionId
      );
    } catch (error) {
      if (!sessionId) throw error;
    }
    try {
      await this.contents.debugger.sendCommand(
        "Emulation.setLocaleOverride",
        { locale },
        sessionId
      );
    } catch (error) {
      if (!sessionId) throw error;
    }
  }

  private async replaceMainScript(): Promise<void> {
    const debuggerApi = this.contents.debugger;
    if (this.mainScriptId) {
      try {
        await debuggerApi.sendCommand(
          "Page.removeScriptToEvaluateOnNewDocument",
          { identifier: this.mainScriptId }
        );
      } catch {
        // The page target may have been replaced.
      }
      this.mainScriptId = null;
    }
    if (!this.documentScript) return;
    const result = (await debuggerApi.sendCommand(
      "Page.addScriptToEvaluateOnNewDocument",
      { source: this.documentScript }
    )) as { identifier?: string };
    this.mainScriptId = result?.identifier ?? null;
  }

  private async enableAutoAttach(): Promise<void> {
    if (!this.debuggerListenerInstalled) {
      this.contents.debugger.on("message", this.handleDebuggerMessage);
      this.debuggerListenerInstalled = true;
    }
    await this.contents.debugger.sendCommand("Target.setAutoAttach", {
      autoAttach: true,
      waitForDebuggerOnStart: true,
      flatten: true
    });
    this.autoAttachEnabled = true;
  }

  private async refreshExistingFrameScripts(): Promise<void> {
    for (const [sessionId, session] of this.sessions) {
      if (session.type !== "iframe") continue;
      await this.installFrameScript(sessionId, session);
    }
  }

  private async handleAttachedTarget(
    params: AttachedTargetParams
  ): Promise<void> {
    const sessionId = params.sessionId;
    if (!sessionId || this.disposed) return;
    const type = params.targetInfo?.type ?? "unknown";
    const session: ChildSession = { type, pageScriptId: null };
    this.sessions.set(sessionId, session);

    try {
      if (
        type === "worker" ||
        type === "shared_worker" ||
        type === "service_worker"
      ) {
        await this.applyChildOverrides(sessionId);
        if (this.documentScript) {
          await this.contents.debugger.sendCommand(
            "Runtime.evaluate",
            { expression: this.documentScript },
            sessionId
          );
        }
        await this.enableNestedAutoAttach(sessionId);
      } else if (type === "iframe") {
        await this.applyChildOverrides(sessionId);
        await this.installFrameScript(sessionId, session);
        await this.enableNestedAutoAttach(sessionId);
      }
    } catch {
      // A child target may disappear or not support a CDP domain.
    } finally {
      try {
        await this.contents.debugger.sendCommand(
          "Runtime.runIfWaitingForDebugger",
          {},
          sessionId
        );
      } catch {
        // The target may already be running or gone.
      }
    }
  }

  private async applyChildOverrides(sessionId: string): Promise<void> {
    if (!this.identity) return;
    const acceptLanguage = acceptLanguageForTab(
      this.privacy,
      this.identity.acceptLanguage
    );
    try {
      await this.contents.debugger.sendCommand("Network.enable", {}, sessionId);
      await this.contents.debugger.sendCommand(
        "Network.setUserAgentOverride",
        {
          userAgent: this.identity.userAgent,
          acceptLanguage,
          platform: "Win32",
          userAgentMetadata: this.identity.metadata
        },
        sessionId
      );
    } catch {
      // Some worker targets do not expose the Network domain.
    }
    await this.applyLocaleAndTimezone(sessionId);
  }

  private async installFrameScript(
    sessionId: string,
    session: ChildSession
  ): Promise<void> {
    const debuggerApi = this.contents.debugger;
    if (session.pageScriptId) {
      try {
        await debuggerApi.sendCommand(
          "Page.removeScriptToEvaluateOnNewDocument",
          { identifier: session.pageScriptId },
          sessionId
        );
      } catch {
        // The iframe target may already be gone.
      }
      session.pageScriptId = null;
    }
    if (!this.documentScript) return;
    try {
      await debuggerApi.sendCommand("Page.enable", {}, sessionId);
      const result = (await debuggerApi.sendCommand(
        "Page.addScriptToEvaluateOnNewDocument",
        { source: this.documentScript },
        sessionId
      )) as { identifier?: string };
      session.pageScriptId = result?.identifier ?? null;
    } catch {
      // Frame targets do not always expose Page semantics.
    }
  }

  private async enableNestedAutoAttach(sessionId: string): Promise<void> {
    try {
      await this.contents.debugger.sendCommand(
        "Target.setAutoAttach",
        {
          autoAttach: true,
          waitForDebuggerOnStart: true,
          flatten: true
        },
        sessionId
      );
    } catch {
      // Nested auto-attach is not available for all target kinds.
    }
  }
}
