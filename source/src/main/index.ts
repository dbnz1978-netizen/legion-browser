import { app } from "electron";
import { startApplication } from "./app/app-lifecycle.js";

startApplication().catch((error: unknown) => {
  console.error("Не удалось запустить ЛЕГИОН:", error);
  app.quit();
});
