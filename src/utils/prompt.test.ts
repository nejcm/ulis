import { describe, expect, it } from "bun:test";
import { join } from "node:path";

import { confirm } from "./prompt.js";

// A child process: the real stdin must be at EOF. A hang fails by timeout.
describe("confirm with a closed stdin", () => {
  it("declines instead of hanging", async () => {
    const promptModule = join(import.meta.dir, "prompt.ts");
    const child = Bun.spawn(
      [
        process.execPath,
        "-e",
        `const { confirm } = await import(${JSON.stringify(promptModule)});` +
          `process.stdout.write("answer=" + (await confirm("Continue?")));`,
      ],
      { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
    );

    const stdout = await new Response(child.stdout).text();
    expect(await child.exited).toBe(0);
    expect(stdout).toContain("answer=false");
  }, 15_000);
});
