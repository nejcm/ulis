import type { Logger } from "../build.js";
import { sanitizeLogText } from "../utils/redact.js";

export function logHeader(logger: Logger | undefined, message: string): void {
  // The only sink that skips sanitizing: pass literals, never remote text.
  logger?.header(message);
}

export function logInfo(logger: Logger | undefined, message: string): void {
  logger?.info(sanitizeLogText(message));
}

export function logSuccess(logger: Logger | undefined, message: string): void {
  logger?.success(sanitizeLogText(message));
}

export function logWarn(logger: Logger | undefined, message: string): void {
  logger?.warn(sanitizeLogText(message));
}
