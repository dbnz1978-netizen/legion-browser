import { app, dialog } from "electron";
import { BrowserService } from "../browser/browser-service.js";
import { IpcController } from "../ipc/ipc-controller.js";
import { NavigationService } from "../navigation/navigation-service.js";
import { WindowManager } from "../window/window-manager.js";
import { GitHubPatStore } from "../modules/updater/update-key-store.js";
import { GitHubApiClient } from "../modules/updater/github-api-client.js";
import { checkForStartupUpdate } from "../modules/updater/startup-update-checker.js";

export function startApplication(): void {
  app.setName("Легион");

  if (process.platform === "win32") {
    app.setAppUserModelId("com.legion.browser");
  }

  let windowIsOpen = false;

  const createWindow = (): void => {
    if (windowIsOpen) return;
    windowIsOpen = true;

    let ipcController: IpcController | undefined;
    const browser = new BrowserService((state) => {
      ipcController?.publishState(state);
    });
    const navigation = new NavigationService(browser);

    const windowManager = new WindowManager(browser.getView(), () => {
      windowIsOpen = false;
      ipcController?.dispose();
    });

    const githubPatStore = new GitHubPatStore();
    ipcController = new IpcController(
      windowManager.getToolbarWebContents(),
      navigation,
      browser,
      githubPatStore,
      new GitHubApiClient(),
      (expanded) => windowManager.setSettingsExpanded(expanded)
    );
    ipcController.register();

    void windowManager.loadToolbar()
      .then(async () => {
        ipcController?.publishState(browser.getState());
        try {
          await navigation.goHome();
        } catch (error) {
          console.warn("Не удалось загрузить Яндекс. Проверьте подключение к интернету.", error);
        } finally {
          ipcController?.publishState(browser.getState());
        }
      })
      .catch((error: unknown) => {
        windowIsOpen = false;
        console.error("Не удалось создать окно Легиона:", error);
        app.quit();
      });
  };

  app.on("activate", () => {
    if (!windowIsOpen) createWindow();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  void app.whenReady()
    .then(async () => {
      try {
        const result = await checkForStartupUpdate(
          app.getVersion(),
          new GitHubPatStore(),
          new GitHubApiClient()
        );

        if (result.status === "update-available") {
          await dialog.showMessageBox({
            type: "info",
            title: "Доступно обновление LEGION",
            message: "Найдена новая версия LEGION: " + result.latestVersion,
            detail: "Сейчас будет запущена установленная версия. Загрузка и безопасная установка обновления будут подключены следующим этапом.",
            buttons: ["Продолжить"],
            defaultId: 0,
            noLink: true
          });
        }
      } catch (error) {
        console.warn("Проверка обновлений LEGION не выполнена. Запускается текущая версия.", error);
        await dialog.showMessageBox({
          type: "warning",
          title: "Проверка обновлений",
          message: "Не удалось проверить обновления LEGION.",
          detail: error instanceof Error ? error.message : "Неизвестная ошибка. Текущая версия будет запущена без обновления.",
          buttons: ["Продолжить"],
          defaultId: 0,
          noLink: true
        });
      }

      createWindow();
    })
    .catch((error: unknown) => {
      console.error("Не удалось запустить Легион:", error);
      app.quit();
    });
}
