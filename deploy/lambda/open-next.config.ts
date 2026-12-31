import type { OpenNextConfig } from "@opennextjs/aws/types/open-next.js";
// The installed versions rather than the declared ranges, so this function runs the same
// ones as every other deployment.
import pdfParse from "../../packages/adapters/node_modules/pdf-parse/package.json";
import pdfjs from "../../packages/adapters/node_modules/pdfjs-dist/package.json";

export default {
  default: {
    // The default wrapper collects a whole answer before returning it, so a chat turn
    // would reach the browser in one block at the end.
    override: { wrapper: "aws-lambda-streaming" },
    // next.config.ts keeps the PDF libraries out of the webpack bundle, and Next.js does
    // not trace them, so the output would lack them. Their native optional dependency is
    // left out on purpose: handlers/pdf-support.ts makes it unnecessary.
    install: {
      packages: [`pdf-parse@${pdfParse.version}`, `pdfjs-dist@${pdfjs.version}`],
      additionalArgs: "--omit=optional",
    },
  },
} satisfies OpenNextConfig;
