import { isSamePath } from "../platforms.js";

export function resolveGlobalInstall(options: {
  readonly globalInstall?: boolean;
  readonly destBase: string;
  readonly userHome: string;
}): boolean {
  return options.globalInstall ?? isSamePath(options.destBase, options.userHome);
}
