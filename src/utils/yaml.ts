import { z } from "zod";

export function emptyYamlAsEmptyObject<S extends z.ZodType>(schema: S) {
  return z.preprocess((input: unknown) => (input == null ? {} : input), schema);
}
