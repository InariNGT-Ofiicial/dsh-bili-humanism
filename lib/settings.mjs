// Only the host can identify a profile. Never infer it from a shared ledger,
// a browser request, the current directory or the process-wide DSH_HOME.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { randomUUID } from "node:crypto";
import { DEFAULT_READ_TOKENS, readTokenLimit } from "./token-gate.mjs";

const writeKeys = [
  "enableHistoryWrites",
  "enableFavoriteWrites",
  "enableLikeWrites",
  "enableCoinWrites",
];

export function settingsFile(profileDir) {
  return typeof profileDir === "string" && isAbsolute(profileDir)
    ? join(profileDir, "bili-humanism", "settings.json")
    : null;
}

const positive = (n) => Number.isSafeInteger(n) && n > 0;
const validators = {
  maxReadTokens: positive,
  maxMediaSeconds: (n) => n === null || positive(n),
  enablePostViewingQuestions: (flag) => typeof flag === "boolean",
};

export function validSettings(values) {
  return (
    values !== null &&
    typeof values === "object" &&
    !Array.isArray(values) &&
    Object.keys(values).length > 0 &&
    Object.entries(values).every(
      ([key, value]) =>
        Object.hasOwn(validators, key) && validators[key](value),
    )
  );
}

export function loadSettings(file) {
  if (!file || !existsSync(file)) return { exists: false, values: {} };
  try {
    const { version, values } = JSON.parse(readFileSync(file, "utf8"));
    if (version === 1 && validSettings(values)) return { exists: true, values };
  } catch {
    // Do not expose local paths, file contents or parser messages to the page.
  }
  return { exists: true, values: {}, error: "SETTINGS_INVALID" };
}

export function writeSettings(file, values) {
  if (!validSettings(values)) throw new Error("SETTINGS_INVALID");
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(
      temporary,
      JSON.stringify({ version: 1, values }, null, 2) + "\n",
      {
        flag: "wx",
        mode: 0o600,
      },
    );
    if (existsSync(file)) copyFileSync(file, file + ".bak");
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function clearSettings(file) {
  if (!existsSync(file)) return false;
  copyFileSync(file, file + ".bak");
  rmSync(file);
  return true;
}

// Project only public fields. Cordis may already have filled schema defaults.
export function pageState(config, loaded, service) {
  const base = {
    maxReadTokens: readTokenLimit(config),
    maxMediaSeconds: config.maxMediaSeconds ?? null,
    enablePostViewingQuestions: config.enablePostViewingQuestions !== false,
  };
  const defaults = {
    maxReadTokens: DEFAULT_READ_TOKENS,
    maxMediaSeconds: null,
    enablePostViewingQuestions: true,
  };
  const values = { ...base, ...loaded.values };
  const sources = {};
  for (const key of Object.keys(base)) {
    sources[key] = Object.hasOwn(loaded.values, key)
      ? "settings"
      : base[key] === defaults[key]
        ? "default"
        : "config";
  }
  for (const key of writeKeys) {
    values[key] = config[key] === true;
    sources[key] = values[key] ? "config" : "default";
  }
  // Question handling, its tool and the shadow hook are constructed together.
  const pending =
    values.enablePostViewingQuestions !==
    (service.config.enablePostViewingQuestions !== false);
  return {
    ok: true,
    values,
    sources,
    learningEnabled: config.enablePersonalityLearning !== false,
    restart: pending ? ["enablePostViewingQuestions"] : [],
    file: { exists: loaded.exists, error: loaded.error ?? null },
  };
}

// A separately configured ASR budget can only tighten the source limit.
// Use the same effective budget on startup and during live updates.
export function withPreferences(config, overrides) {
  const merged = { ...config, ...overrides };
  const cap = config.limits?.asrSeconds;
  if (cap !== undefined && overrides.maxMediaSeconds != null) {
    merged.limits = {
      ...config.limits,
      asrSeconds: Math.min(cap, overrides.maxMediaSeconds),
    };
  }
  return merged;
}

export function applyLive(service, config, overrides) {
  const merged = withPreferences(config, overrides);
  service.config.maxReadTokens = readTokenLimit(merged);
  service.config.maxMediaSeconds = merged.maxMediaSeconds ?? undefined;
  service.limits.asrSeconds =
    merged.limits?.asrSeconds ??
    merged.maxMediaSeconds ??
    Number.MAX_SAFE_INTEGER;
}
