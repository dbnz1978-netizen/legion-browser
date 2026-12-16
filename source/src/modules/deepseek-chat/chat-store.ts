import type { ModuleHostApi } from "../../shared/module-host-api.js";
import { StatePersistence } from "./storage.js";
import type {
  AppState,
  ChatSession,
  ChatUsage
} from "./types.js";

export class ChatStore {
  private readonly persistence: StatePersistence;
  private readonly stateValue: AppState;

  constructor(host: ModuleHostApi, state: AppState) {
    this.stateValue = state;
    this.persistence = new StatePersistence(host);
  }

  get state(): AppState {
    return this.stateValue;
  }

  activeSession(): ChatSession | null {
    const id = this.stateValue.activeSessionId;
    return this.getSession(id);
  }

  getSession(id: string | null): ChatSession | null {
    if (!id) return null;
    return this.stateValue.sessions.find((session) => session.id === id) ?? null;
  }

  selectSession(id: string | null): void {
    if (id && !this.getSession(id)) return;
    this.stateValue.activeSessionId = id;
  }

  createSession(title: string): ChatSession {
    const now = new Date().toISOString();
    const session: ChatSession = {
      id: crypto.randomUUID(),
      title,
      createdAt: now,
      updatedAt: now,
      messages: []
    };
    this.stateValue.sessions.push(session);
    this.stateValue.activeSessionId = session.id;
    return session;
  }

  deleteSession(id: string): void {
    this.stateValue.sessions = this.stateValue.sessions.filter(
      (session) => session.id !== id
    );
    if (this.stateValue.activeSessionId === id) {
      this.stateValue.activeSessionId = null;
    }
  }

  renameSession(id: string, title: string): void {
    const session = this.getSession(id);
    if (!session) return;
    session.title = title;
    session.updatedAt = new Date().toISOString();
  }

  setSettings(model: string, effort: string): void {
    this.stateValue.settings = { ...this.stateValue.settings, model, effort };
  }

  setComposerHeight(height: number): void {
    this.stateValue.settings.composerHeight = height;
  }

  addUsage(usage: ChatUsage): void {
    this.stateValue.usage.promptTokens += usage.promptTokens;
    this.stateValue.usage.completionTokens += usage.completionTokens;
    this.stateValue.usage.totalTokens += usage.totalTokens;
    this.stateValue.usage.requests += usage.requests ?? 1;
    this.stateValue.usage.cacheHitTokens += usage.cacheHitTokens;
    this.stateValue.usage.cacheMissTokens += usage.cacheMissTokens;
  }

  resetUsage(): void {
    this.stateValue.usage = {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      requests: 0,
      cacheHitTokens: 0,
      cacheMissTokens: 0
    };
    for (const session of this.stateValue.sessions) {
      for (const message of session.messages) message.usage = null;
    }
  }

  saveSoon(): void {
    this.persistence.schedule(() => this.stateValue);
  }

  saveNow(): Promise<void> {
    return this.persistence.saveNow(() => this.stateValue);
  }
}
