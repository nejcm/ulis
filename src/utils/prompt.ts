import { stdin as input, stdout as output } from "node:process";
import { createInterface } from "node:readline/promises";

// Not a security gate: a piped `y` is accepted here; `install/runtime.ts` refuses it for remote commands.
export async function confirm(question: string): Promise<boolean> {
  const rl = createInterface({ input, output });
  try {
    // `rl.question` never settles at stdin EOF; racing `close` makes a closed stdin decline instead of hang.
    const answered = rl.question(`${question} [y/N] `).then(
      (answer) => answer.trim().toLowerCase(),
      () => undefined,
    );
    const closed = new Promise<undefined>((resolveClosed) => rl.once("close", () => resolveClosed(undefined)));
    const answer = await Promise.race([answered, closed]);
    if (answer === undefined) output.write("\n");
    return answer === "y" || answer === "yes";
  } finally {
    rl.close();
  }
}
