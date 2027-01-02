// The UI function's entry. OpenNext builds the server itself; this sits beside its
// index.mjs (`npm run build:web`) because Next.js reads the environment as it loads, so
// the signing key has to be there first.

import { loadSecrets } from "./secrets.js";

await loadSecrets();

// Through a variable, so the bundler leaves the import for the deployed directory.
const openNextServer = "./index.mjs";
export const { handler } = await import(openNextServer);
