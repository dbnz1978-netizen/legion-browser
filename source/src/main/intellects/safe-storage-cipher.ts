import { safeStorage } from "electron";
import type { SecretCipher } from "./secret-cipher.js";

export const safeStorageCipher: SecretCipher = {
  encrypt(value: string): Buffer {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error(
        "Системное шифрование недоступно: ключ нельзя сохранить безопасно."
      );
    }
    return safeStorage.encryptString(value);
  },
  decrypt(value: Buffer): string {
    return safeStorage.decryptString(value);
  }
};
