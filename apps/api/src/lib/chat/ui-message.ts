import type { TurnStreamAnnotation } from "@wayfinder/domain";
import type { UIMessage } from "ai";

// What the chat stream writes. The UI declares the same type for what it reads; the
// contract fingerprint covers it, so the two cannot drift apart unnoticed.
export type ChatUiMessage = UIMessage<never, { "turn-annotation": TurnStreamAnnotation }>;
