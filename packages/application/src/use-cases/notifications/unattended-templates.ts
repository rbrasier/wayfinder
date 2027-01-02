import type { AgentTaskNeed } from "@wayfinder/domain";
import type { EmailContent } from "./templates";

// Subject/body builders for the alerts sent when a run needs a person (ADR-065 §6,
// ADR-071 §6). Kept
// beside templates.ts in the same no-framework style; bodies stay to names, the
// reason and a link, so no step output reaches an inbox.

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const build = (subject: string, lines: string[], url: string, linkText: string): EmailContent => ({
  subject,
  text: [...lines, "", `${linkText}: ${url}`].join("\n"),
  html: [
    ...lines.map((line) => `<p>${escapeHtml(line)}</p>`),
    `<p><a href="${escapeHtml(url)}">${escapeHtml(linkText)}</a></p>`,
  ].join("\n"),
});

export const buildRunFailedEmail = (input: {
  runName: string;
  stepName: string;
  reason: string;
  sessionUrl: string;
}): EmailContent =>
  build(
    `Unattended run stopped at '${input.stepName}'`,
    [
      `The unattended run '${input.runName}' stopped at the step '${input.stepName}'.`,
      `Reason: ${input.reason}`,
      "Open the run to see what happened, then retry the step once the cause is fixed.",
    ],
    input.sessionUrl,
    "Open the run",
  );

export const buildAwaitingPersonEmail = (input: {
  runName: string;
  stepName: string;
  sessionUrl: string;
}): EmailContent =>
  build(
    `'${input.stepName}' needs you`,
    [`The unattended run '${input.runName}' has reached '${input.stepName}', which needs a person to continue.`],
    input.sessionUrl,
    "Open the run",
  );

interface AgentNeedsPerson {
  runName: string;
  stepName: string;
  agentName: string;
  sessionUrl: string;
}

const AGENT_NEED_COPY: Record<AgentTaskNeed, (input: AgentNeedsPerson) => { subject: string; lines: string[] }> = {
  approval: ({ agentName, stepName, runName }) => ({
    subject: `'${stepName}' needs your approval before it goes to ${agentName}`,
    lines: [
      `'${stepName}' in '${runName}' is done by ${agentName}, which is run outside your organisation.`,
      "Nothing has been sent yet. Open the chat to see what would be sent, then approve it or stop it going.",
    ],
  }),
  reply: ({ agentName, stepName, runName }) => ({
    subject: `${agentName} has a question about '${stepName}'`,
    lines: [`${agentName} is working on '${stepName}' in '${runName}' and is waiting for your answer.`],
  }),
  result: ({ agentName, stepName, runName }) => ({
    subject: `'${stepName}' needs you to enter its result`,
    lines: [
      `${agentName} gave no result for '${stepName}' in '${runName}'.`,
      "Open the chat to enter the result yourself, ask the agent to try again, or stop the run.",
    ],
  }),
};

export const buildAgentNeedsPersonEmail = (input: AgentNeedsPerson & { need: AgentTaskNeed }): EmailContent => {
  const { subject, lines } = AGENT_NEED_COPY[input.need](input);
  return build(subject, lines, input.sessionUrl, "Open the chat");
};

export const buildWatchPausedEmail = (input: {
  watchName: string;
  reason: string;
  watchUrl: string;
}): EmailContent =>
  build(
    `Event Watch '${input.watchName}' has paused`,
    [
      `The Event Watch '${input.watchName}' has paused and will not start any runs until it is resumed.`,
      `Reason: ${input.reason}`,
    ],
    input.watchUrl,
    "Open the watch",
  );
