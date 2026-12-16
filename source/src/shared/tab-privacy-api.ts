export interface TabIdentitySettings {
  timezone: string | null;
  locale: string | null;
  languages: string[];
}

export interface TabFingerprintSettings {
  enabled: boolean;
  seed: string;
}

export interface TabPrivacySettings {
  identity: TabIdentitySettings;
  fingerprint: TabFingerprintSettings;
}

export interface TabIdentityInput {
  timezone?: string | null;
  locale?: string | null;
  languages?: string[];
}

export interface TabFingerprintInput {
  enabled?: boolean;
  seed?: string;
}

export interface TabPrivacyInput {
  identity?: TabIdentityInput;
  fingerprint?: TabFingerprintInput;
}

export function emptyTabIdentitySettings(): TabIdentitySettings {
  return { timezone: null, locale: null, languages: [] };
}

export function emptyTabPrivacySettings(): TabPrivacySettings {
  return {
    identity: emptyTabIdentitySettings(),
    fingerprint: { enabled: false, seed: "" }
  };
}

export function sameTabPrivacySettings(
  left: TabPrivacySettings,
  right: TabPrivacySettings
): boolean {
  return (
    left.identity.timezone === right.identity.timezone &&
    left.identity.locale === right.identity.locale &&
    sameStringList(left.identity.languages, right.identity.languages) &&
    left.fingerprint.enabled === right.fingerprint.enabled &&
    left.fingerprint.seed === right.fingerprint.seed
  );
}

function sameStringList(left: string[], right: string[]): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}
