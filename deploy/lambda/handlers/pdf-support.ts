// pdf.js creates one DOMMatrix as it loads and takes the class from @napi-rs/canvas, a
// native library these bundles do not ship. Only drawing a page uses it; the application
// reads text, so an empty class is enough to let the library load.
class UndrawableMatrix {}

const globals = globalThis as { DOMMatrix?: unknown };
globals.DOMMatrix ??= UndrawableMatrix;
