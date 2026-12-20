# Extraction: many-files records, run facts, tolerant parsing, XLSX, index status (v0.41.19)

## Approved change summary

Brings in the extraction change set and finishes it: the knowledge index count it
added is now shown to authors, run facts count option names that contain "and"
correctly, a many-files record looks up only its own files, and file names reach the
prompt as bounded single quoted lines.

- **Many-files records** (`ProcessExtractionTask`, `mergeFieldResults`): each file of a
  record is told the record's label and its sibling files, and to answer only from
  itself. Narrative fields are combined per file (labelled with the file's name,
  lowest confidence, no single source reference) instead of won by the most confident
  file; a human correction still wins. Sibling files are fetched by id
  (`getDocument`), not by listing the run. Their paths go into the prompt with
  control characters and quotes removed, collapsed to one line, capped at 200
  characters and quoted.
- **Run facts** (`run-facts.ts`): the run narrative is given counts computed from all
  records — total, how many gave each field, and per-option counts with record names —
  and told to quote them rather than count. Multiple-choice options are matched as
  whole phrases, longest first; commas, semicolons, new lines and "and" only separate
  matched options, and leftover text counts as another answer. The narrative gets an
  8,192-token output budget (reasoning off arrives with the structured-output
  repair change, v0.41.17), and says so when it could not be
  written.
- **Seeding**: a run's documents are claimed only once it has records; records and
  their document links are written in one transaction; a run whose files match no
  record settles them as exceptions.
- **Tolerant field parsing** (`buildExtractionResultSchema`): lists, numbers and
  booleans read as text; a bare value is kept at confidence 50 with a check-me
  rationale; a stringified (or one-brace-short) entry is unwrapped; an incomplete
  source reference is dropped rather than rejecting the record.
- **XLSX** accepted for knowledge documents and chat uploads. The flow editor's
  upload picker now takes its accepted types from the shared allow-list, and XLSX
  chips are labelled.
- **Index status** (`flow.indexStatus`, `countActiveChunksByFlow`): each knowledge
  document chip in the flow editor shows its chunk count, or "Not indexed" in amber
  with a tooltip pointing an admin to the RAG Embeddings re-index. Refreshed after an
  upload or removal.

## Tests

- `run-facts.test.ts` (option names containing "and", whole-word matching),
  `batch-engine.test.ts` (sibling note, sibling lookup by id, prompt-safe names,
  narrative combine), `generate-run-documents.test.ts`, `start-batch-run.test.ts`,
  `extraction-record.test.ts`, `shared/schemas/extraction.test.ts`,
  `session-uploads.test.ts`, `drizzle-extraction-run-repository.test.ts`,
  `context-doc-index-label.test.ts` (new).
- No e2e — covered at the domain, application, adapter and component-helper layers.

## Known limitations

- A "Not indexed" document is fixed by the admin-wide re-index; there is no
  per-document re-index.

## Version

0.41.18 → **0.41.19** (PATCH on release/alpha-3: new behaviour). `VERSION` and `package.json` match.
