import type { ErrorRequestHandler } from "express";

// Express raises a URIError for an address that is not valid percent-encoding, which
// is the caller's mistake and not worth an entry in the error log.
export const malformedAddressHandler: ErrorRequestHandler = (error, _request, response, next) => {
  if (!(error instanceof URIError)) {
    next(error);
    return;
  }
  response.status(400).json({ error: "Malformed address." });
};
