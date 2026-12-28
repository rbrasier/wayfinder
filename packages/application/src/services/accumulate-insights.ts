import type { GatheredContextItem, SessionMessage } from "@wayfinder/domain";

export type Insight = GatheredContextItem;

// Assistant turns gather insights; a system message carries them only when it
// opens an unattended run with its trigger inputs (`run-started-message.ts`).
export function accumulateInsights(messages: SessionMessage[]): Insight[] {
  const order: string[] = [];
  const values = new Map<string, Insight>();

  for (const message of messages) {
    if (message.role === "user") continue;
    const payload = message.aiPayload;
    if (!payload) continue;

    for (const item of payload.contextGathered) {
      if (!values.has(item.key)) order.push(item.key);
      values.set(item.key, item);
    }
  }

  return order.map((key) => values.get(key)!);
}
