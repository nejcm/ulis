import { pathToFileURL } from "node:url";

import { launchTuiWithBun, resolveTuiEntrypoint } from "../tui/launcher.js";

export async function tuiCmd(): Promise<void> {
  if (process.versions.bun != null) {
    const entrypoint = resolveTuiEntrypoint();
    if (entrypoint == null) {
      console.error("Could not locate the ULIS TUI entrypoint. Reinstall @nejcm/ulis and try again.");
      process.exit(1);
    }
    // A computed specifier keeps the bundler from pulling OpenTUI, which only loads under Bun, into dist/cli.js.
    const mod = (await import(pathToFileURL(entrypoint).href)) as { runTui: () => Promise<void> };
    await mod.runTui();
    return;
  }

  const code = await launchTuiWithBun();
  if (code !== 0) process.exit(code);
}
