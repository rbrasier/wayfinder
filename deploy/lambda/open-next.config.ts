import type { OpenNextConfig } from "@opennextjs/aws/types/open-next.js";

// The default wrapper collects a whole answer before returning it, so a chat turn would
// reach the browser in one block at the end.
export default {
  default: { override: { wrapper: "aws-lambda-streaming" } },
} satisfies OpenNextConfig;
