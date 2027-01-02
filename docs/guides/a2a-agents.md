# Using agents in a flow (A2A)

An AI task step can be done by an agent another team runs, as long as the agent
speaks the [Agent2Agent (A2A) protocol](https://a2a-protocol.org). This guide is for
the admin who registers agents, the author who picks one, and the team that runs one.

## For admins: switch agents on

Agents are **off** until an admin turns on the `a2a_agents` flag under **Admin →
Flags**. The AI task step (`ai_task_node`) must be on too. To limit which authors may
give work to agents, set roles on the flag. People running a published flow do not
need the role.

Turning the flag off again stops all contact with agents:

- **Admin → Agents** disappears, but registered agents are kept.
- Authors cannot pick an agent, and a flow that uses one cannot be published.
- A run that reaches an agent's step, or is waiting for an agent, goes to the person
  named on the step, who can enter the result or stop the run. The agent is not told.

## For admins: register an agent

**Admin → Agents** is part of **Technical administration**, like MCP Servers. Global
admins have it, and so does anyone whose role grants that permission.

| Setting | What to enter |
| ------- | ------------- |
| Label | What authors see |
| Agent Card address | The address of the agent's card, usually ending `/.well-known/agent-card.json` |
| What it does | A short description for authors |
| Who runs this agent? | **Internal** if your own organisation runs it, otherwise **External**. New agents start as External |
| Request timeout | How long one request may take, 1 to 120 seconds. This is not how long the task may take |
| Authentication | None, a bearer token, or OAuth client credentials |
| Custom headers | Any extra headers the agent needs |

Each agent's row has **Test**, which checks that Wayfinder can reach it, **Details**
for the label, address and description, and **Credentials**. Who runs it and the
timeout are changed in the row itself.

Internal and external agents can both be used in flows. The marker is there so
people know where data goes: authors see it when they pick an agent, and it is
recorded on the task, on the result and in the audit log. Changing it later does not
change what was already recorded. MCP servers are marked the same way.

Before anything goes to an **external** agent, a person sees the request and approves
it, unless the step's author turned that off. Internal agents are not affected, and
neither are MCP servers.

To stop one agent being used, press **Disable**. Flows that use it can no longer be
published. A run that reaches its step, or is waiting for it, goes to the step's
reviewer.

The agent's card may only point to the same address (scheme, host and port) as the
one you registered. Wayfinder never follows redirects.

## For authors: give an AI task to an agent

In an AI task step, set **Who does this task** to **An agent**. The choice appears
once an admin has switched agents on and registered one.

- **What the agent receives:** the instruction, the inputs you pick, and the list of
  output fields. Nothing else from the chat.
- **Time limit:** up to 7 days. Time spent waiting for a person does not count.
- **If the agent cannot finish, ask:** the person who deals with it.

Confidence, skills and MCP tools do not apply, because Wayfinder's AI is not doing
the work. Test runs call the real agent.

Under **Advanced**:

- **Ask for approval before sending to an external agent** is on. Turn it off only if
  the inputs are safe to leave your organisation every time.
- **Allow continuing without a result** is off. Turn it on if the flow still makes sense
  without the agent's answer. Later steps then get empty values.

### What happens in a run

- **The agent is external:** a card in the chat shows who the request goes to and what
  will be sent, with **Approve and send** and **Don't send**. The person running the
  chat decides. In a run with nobody in the chat, the reviewer is emailed and decides.
  Who approved it, and when, is recorded. If it is not sent, the reviewer is asked for
  the result.

- The run waits in the background. Wayfinder checks for an answer about once a minute.
- **The agent asks a question:** the person running the chat answers it there. In
  a run with nobody in the chat, the reviewer does. The reply is sent word for word.
- **The agent refuses, fails, runs out of time, or leaves out a required field:** the
  reviewer opens the chat and types the result. Wayfinder fills in the fields for
  them to check, and nothing is saved until they do. The result is recorded as theirs.
- The same person can also ask the agent again or stop the run. Asking again may mean
  the agent acts on both requests.
- If the author allowed it, they can also choose **Continue without a result**. They must
  give a reason, which is shown on the result and recorded.

## For the team running the agent

Wayfinder supports A2A 1.0 and 0.3, over JSON-RPC or HTTP+JSON. It checks on tasks by
polling. It does not use streaming or push notifications, and does not exchange files.

### What Wayfinder sends

One message with two parts. The text part has the instruction, any inputs and the
fields to return. The data part has the same content as JSON:

```json
{
  "instruction": "Score this supplier for fraud risk.",
  "inputs": { "supplier_name": "Acme Ltd" },
  "outputFields": [
    { "key": "score", "label": "Score", "type": "number", "required": true },
    { "key": "reason", "label": "Reason", "type": "text", "required": true }
  ]
}
```

### What to return

Complete the task with an artifact that has one data part, using each field's `key`:

```json
{ "score": 87, "reason": "Trading for 12 years with no adverse records." }
```

- A text part that is entirely one JSON object also works.
- If the step has exactly one text field, plain text works.
- Values are stored as you send them. A yes/no field can be `true` or `false`, a
  field that takes several choices can be an array of strings, and a repeating group
  is an array of objects.
- Leaving out a required field, or sending a value the field does not allow, sends
  the whole task to a person.
- Answers over 200,000 characters are refused.

To ask a question, move the task to `TASK_STATE_INPUT_REQUIRED` with the question as
the status message. The reply arrives as a new message on the same task. If you
cannot do the task, end it as failed or rejected and say why: the reviewer sees that
text.

Each message has its own `messageId`. If Wayfinder loses the connection while
sending, it does not send again by itself; a person decides.
