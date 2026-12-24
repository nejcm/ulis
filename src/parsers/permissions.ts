import { PermissionsConfigSchema, type PermissionsConfig } from "../schema.js";
import type { ConfigDiagnosticOptions } from "../utils/config-loader.js";
import { loadValidatedConfigFile } from "../utils/config-loader.js";

export function loadPermissions(sourceDir: string, diagnostic?: ConfigDiagnosticOptions): PermissionsConfig {
  return loadValidatedConfigFile({
    dir: sourceDir,
    baseName: "permissions",
    schema: PermissionsConfigSchema,
    defaultValue: {},
    diagnostic,
  });
}
