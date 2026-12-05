# Structured output repair, reasoning off, recorded-value fallback (v0.41.16)

## Approved change summary

Finishes the structured-output change set. Near-miss structured output is repaired
before it fails the schema, prose-only AI calls run with reasoning off, and a
structured step's record falls back to the values its own turns recorded — with the
extraction failure behind that fallback now reported instead of swallowed.

- **Repair** (`adapters/ai/structured-output-repair.ts`, via the AI SDK's
  `experimental_repairText` on `generateObject` and `streamObject`): only runs after
  parsing or validation has failed. Unwraps an object nested one level down under
  `parameters` / `input` / `arguments` / `properties` / `json`, and turns a number or
  boolean into text where the schema wants text, including inside a union's list
  rows. The repaired text must still pass the schema.
- **Reasoning off** (`GenerateTextInput.reasoning`, `adapters/ai/reasoning-options.ts`):
  thinking disabled for Anthropic, and for Anthropic models on Bedrock through the
  Converse field directly (`@ai-sdk/amazon-bedrock` 3.0 does not forward
  `reasoningConfig: "disabled"`). Other providers keep their default. Used by the
  three calls that only write prose: the extraction-run summary, the approval
  subject sentence and the chat title (capped at 30 tokens).
- **Recorded-value fallback** (`CaptureStructuredStepOutput`): values the step's own
  assistant turns recorded (`aiPayload.contextGathered`, matched by field key or
  label) fill fields the extraction left blank, and stand in when the extraction
  fails. Extracted values still win. On a stand-in, the use case returns the
  extraction error as `extractionError`, and `captureStructuredRecord` logs it as a
  `warn` with the session, step and error code.

## Business rules

- When the extraction-run summary, approval subject or chat title calls an Anthropic
  model (direct or via Bedrock), thinking is off.
- When a structured step's extraction fails and the step's turns recorded values, the
  record is saved from those values and a warning is logged.
- When the extraction fails and nothing was recorded, the step fails and an error is
  logged, as before.

## Tests

- `adapters/ai/structured-output-repair.test.ts`, `adapters/ai/reasoning-options.test.ts`
- `application/use-cases/document/capture-structured-output.test.ts` (fallback, and
  the returned `extractionError`)
- `application/use-cases/extraction/generate-run-documents.test.ts`,
  `application/use-cases/approvals/resolve-approval-subject.test.ts` (reasoning off)
- `apps/web/.../stream/structured-capture.test.ts` (new: warning on fallback, nothing
  on success, error when no record), `turn-helpers.test.ts` (title reasoning off)
- No e2e — covered at the adapter, application and route-helper layers.

## Known limitations

- Group (list) fields are never filled from recorded values — `contextGathered` holds
  strings only — so a stand-in record leaves them blank.

## Version

0.41.15 → **0.41.16** (PATCH on release/alpha-3: new behaviour). `VERSION` and `package.json` match.
