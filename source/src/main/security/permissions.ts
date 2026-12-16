import { session, type Session } from "electron";

/**
 * Denies sensitive browser permissions for all site views. There is no
 * permission UI in this version, so a default-deny policy is safer than
 * Electron's automatic approval of site permission requests.
 */
export function configureSafeSessionPermissions(
  targetSession: Session = session.defaultSession
): void {
  targetSession.setPermissionRequestHandler(
    (_webContents, _permission, callback) => callback(false)
  );
  targetSession.setPermissionCheckHandler(() => false);
  targetSession.setDevicePermissionHandler(() => false);
  targetSession.setDisplayMediaRequestHandler((_request, callback) =>
    callback(null)
  );
}
