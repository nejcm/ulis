import { z } from "zod";

import { emptyYamlAsEmptyObject } from "../utils/yaml.js";

export const UlisConfigSchema = emptyYamlAsEmptyObject(
  z.object({
    version: z.literal(1).default(1),
    name: z.string().min(1).default("ulis"),
    unsupportedPlatformRules: z.enum(["inject", "exclude"]).default("inject").optional(),
    runner: z.enum(["npx", "bunx"]).optional(),
  }),
);

export type UlisConfig = z.infer<typeof UlisConfigSchema>;
