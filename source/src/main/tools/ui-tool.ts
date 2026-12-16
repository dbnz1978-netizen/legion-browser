import type { SettingsPanel } from "../settings-panel/settings-panel.js";
import type { SidePanel } from "../side-panel/side-panel.js";
import type { TabManager } from "../tabs/tab-manager.js";
import type { WindowManager } from "../window/window-manager.js";
import {
  actionOf,
  allowedKeys,
  inputRecord,
  requiredNumber
} from "./input.js";
import type { ToolDomain } from "./registry.js";

const ACTIONS = [
  "get_state",
  "toggle_side_panel",
  "set_side_panel_width",
  "open_settings",
  "close_settings",
  "minimize_window",
  "toggle_maximize_window"
] as const;
const KEYS = ["action", "width"] as const;

export function createUiTool(
  windowManager: WindowManager,
  sidePanel: SidePanel,
  settingsPanel: SettingsPanel,
  tabs: TabManager
): ToolDomain {
  return {
    definition: {
      name: "ui",
      description:
        "Состояние и управление интерфейсом: боковой блок, блок настроек, свёртывание и разворачивание окна. Закрытие всего окна не входит.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["action"],
        properties: {
          action: { type: "string", enum: ACTIONS },
          width: { type: "number", description: "Ширина правого блока для set_side_panel_width." }
        }
      }
    },
    async execute(raw) {
      const input = inputRecord(raw);
      allowedKeys(input, KEYS);
      const action = actionOf(input, ACTIONS);
      switch (action) {
        case "get_state":
          return {
            ok: true,
            data: {
              browser: tabs.getState(),
              sidePanelOpen: sidePanel.getWebContents().isDestroyed()
                ? false
                : windowManager.isSidePanelOpen(),
              sidePanelWidth: sidePanel.getWidth(),
              settingsOpen: settingsPanel.isOpen()
            }
          };
        case "toggle_side_panel":
          sidePanel.toggle();
          return {
            ok: true,
            data: { sidePanelOpen: windowManager.isSidePanelOpen(), sidePanelWidth: sidePanel.getWidth() }
          };
        case "set_side_panel_width": {
          const width = requiredNumber(input, "width");
          sidePanel.setWidth(width);
          return {
            ok: true,
            data: { sidePanelOpen: windowManager.isSidePanelOpen(), sidePanelWidth: sidePanel.getWidth() }
          };
        }
        case "open_settings":
          await settingsPanel.open();
          return { ok: true, data: { settingsOpen: settingsPanel.isOpen() } };
        case "close_settings":
          settingsPanel.close();
          return { ok: true, data: { settingsOpen: settingsPanel.isOpen() } };
        case "minimize_window":
          windowManager.minimizeWindow();
          return { ok: true, data: { minimized: true } };
        case "toggle_maximize_window":
          windowManager.toggleMaximizeWindow();
          return { ok: true, data: { maximized: windowManager.isMaximized() } };
        default:
          return { ok: false, error: { code: "INVALID_ACTION", message: "Неизвестное действие." } };
      }
    }
  };
}
