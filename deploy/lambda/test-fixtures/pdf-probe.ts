// Bundled and run beside a deployed function's files by the stack test: reads the same
// PDF through both of the application's PDF readers.
import "../handlers/pdf-support";
import { DocumentExtractorService } from "../../../packages/adapters/src/extraction/document-extractor-service";
import { PdfJsAnchorLocator } from "../../../packages/adapters/src/signing/pdf-anchor-locator";
import { onePagePdf } from "./one-page-pdf";

const text = "Quarterly supplier review";
const buffer = onePagePdf(text);

const extractor = new DocumentExtractorService({} as never);
const extracted = await extractor.extract({ buffer, mimeType: "application/pdf" });
if (extracted.error) throw extracted.error;
console.log(`text: ${extracted.data}`);

const located = await new PdfJsAnchorLocator().locate(buffer, [text]);
if (located.error) throw located.error;
console.log(`anchor: ${located.data[text]?.page}`);
