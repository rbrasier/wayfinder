import { z } from "zod";

// Write-only: accepted on register/update, never returned by any procedure.
export const signInInputs = {
  bearerToken: z.string().nullable().optional(),
  customHeaders: z.record(z.string(), z.string()).nullable().optional(),
  // OAuth 2.0 client credentials (issue #361). An absent client secret keeps the
  // saved one; null stops the connection using OAuth.
  oauth: z
    .object({
      tokenUrl: z.string().max(2048),
      clientId: z.string().max(512),
      clientSecret: z.string().max(4096).optional(),
      scope: z.string().max(1024).nullable().optional(),
      audience: z.string().max(2048).nullable().optional(),
      clientAuthMethod: z.enum(["client_secret_basic", "client_secret_post"]).optional(),
    })
    .nullable()
    .optional(),
};
