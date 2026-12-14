import { readFileSync } from "node:fs";
import { inspect } from "./policy.ts";

try {
  const reason = await inspect(JSON.parse(readFileSync(0, "utf8")), process.env.PASSE_PROVIDER_AGENT!, process.env.PASSE_PROVIDER_HOLD!);
  if (reason) {
    process.stderr.write(reason + "\n");
    process.exitCode = 2;
  }
} catch {
  process.stderr.write("Passe could not check this tool call.\n");
  process.exitCode = 2;
}
