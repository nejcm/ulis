import { constants } from "node:os";

import { createCliRenderer, CliRenderEvents, type CliRenderer } from "@opentui/core";

import { TuiController, type TuiControllerOptions } from "./tui/controller.js";
import { createInterruptGuard, type InterruptGuard } from "./utils/interrupt.js";

type RunTuiOptions = Omit<TuiControllerOptions, "interruptGuard"> & {
  readonly createRenderer?: () => Promise<CliRenderer>;
  readonly onController?: (controller: TuiController) => void;
};

export async function runTui(options: RunTuiOptions = {}): Promise<void> {
  const { createRenderer, onController, ...controllerOptions } = options;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  let controller: TuiController | undefined;
  let interruptedCode: number | undefined;
  const guard: InterruptGuard = createInterruptGuard(true, (signal) => {
    const code = 128 + constants.signals[signal];
    interruptedCode = code;
    if (controller) {
      void controller.shutdown(code).catch(() => {
        // Shutdown turns the UI off and exits; if it rejects, nothing else ends the process.
        guard.release();
        exit(code);
      });
    } else {
      guard.release();
      exit(code);
    }
  });

  let renderer: CliRenderer;
  try {
    renderer = await (
      createRenderer ??
      (() =>
        createCliRenderer({
          exitOnCtrlC: false,
          useMouse: true,
          targetFps: 30,
          // OpenTUI would otherwise handle these signals itself and tear the renderer down during a shutdown.
          exitSignals: [],
        }))
    )();
  } catch (error) {
    guard.release();
    if (interruptedCode != null) return;
    throw error;
  }

  if (interruptedCode != null) {
    try {
      renderer.destroy();
    } catch {}
    return;
  }

  controller = new TuiController(renderer, { ...controllerOptions, interruptGuard: guard });
  onController?.(controller);
  renderer.on(CliRenderEvents.RESIZE, () => controller.render());
  controller.render();
}

if (import.meta.main) {
  runTui().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Failed to start the ULIS TUI: ${message}`);
    process.exit(1);
  });
}
