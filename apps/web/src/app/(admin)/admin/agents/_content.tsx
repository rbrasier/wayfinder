"use client";

import { Fragment, useState } from "react";
import {
  AGENT_CLASSIFICATION_OPTIONS,
  agentDetailsFrom,
  agentRegistrationFrom,
  agentTestSummary,
  EMPTY_AGENT_FORM,
  hasAgentDetails,
  INVALID_TIMEOUT,
  type AgentClassificationValue,
  type AgentDetailsForm,
  type AgentRegistrationForm,
} from "@/components/admin/agent-form-model";
import { ConnectionCredentialsEditor } from "@/components/admin/connection-credentials-editor";
import { credentialSummary, secondsToTimeoutMs, timeoutMsToSeconds } from "@/components/admin/mcp-server-form-model";
import { McpSignInFields } from "@/components/admin/mcp-sign-in-fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/trpc/client";

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs";

const CLASSIFICATION_CHOICES = AGENT_CLASSIFICATION_OPTIONS.map((option) => (
  <option key={option.value} value={option.value}>
    {option.label}
  </option>
));

interface AgentDetailsFieldsProps {
  idPrefix: string;
  values: AgentDetailsForm;
  onChange: (patch: Partial<AgentDetailsForm>) => void;
}

function AgentDetailsFields({ idPrefix, values, onChange }: AgentDetailsFieldsProps) {
  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-label`}>Label</Label>
        <Input
          id={`${idPrefix}-label`}
          value={values.label}
          onChange={(event) => onChange({ label: event.target.value })}
          placeholder="Fraud risk check"
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-card-url`}>Agent Card address</Label>
        <Input
          id={`${idPrefix}-card-url`}
          value={values.cardUrl}
          onChange={(event) => onChange({ cardUrl: event.target.value })}
          placeholder="https://agent.example.com/.well-known/agent-card.json"
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-description`}>What it does (shown to flow authors)</Label>
        <Input
          id={`${idPrefix}-description`}
          value={values.description}
          onChange={(event) => onChange({ description: event.target.value })}
        />
      </div>
    </>
  );
}

interface AgentDetailsEditorProps {
  agent: { id: string; label: string; cardUrl: string; description: string | null };
  isSaving: boolean;
  error: string | null;
  onSave: (details: ReturnType<typeof agentDetailsFrom>) => void;
  onCancel: () => void;
}

function AgentDetailsEditor({ agent, isSaving, error, onSave, onCancel }: AgentDetailsEditorProps) {
  const [values, setValues] = useState<AgentDetailsForm>({ ...agent, description: agent.description ?? "" });
  return (
    <div className="space-y-2 py-2">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <AgentDetailsFields
          idPrefix={`agent-${agent.id}`}
          values={values}
          onChange={(patch) => setValues((current) => ({ ...current, ...patch }))}
        />
      </div>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      <div className="space-x-2">
        <Button size="sm" onClick={() => onSave(agentDetailsFrom(values))} disabled={isSaving || !hasAgentDetails(values)}>
          {isSaving ? "Saving…" : "Save details"}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={isSaving}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function RegisterAgentCard({ onRegistered }: { onRegistered: () => void }) {
  const [form, setForm] = useState<AgentRegistrationForm>(EMPTY_AGENT_FORM);
  const [error, setError] = useState<string | null>(null);
  const change = (patch: Partial<AgentRegistrationForm>) => setForm((current) => ({ ...current, ...patch }));
  const register = trpc.agent.register.useMutation({
    onSuccess: () => {
      setForm(EMPTY_AGENT_FORM);
      setError(null);
      onRegistered();
    },
    onError: (cause) => setError(cause.message),
  });

  const submit = () => {
    const built = agentRegistrationFrom(form);
    setError(built.problem);
    if (built.registration) register.mutate(built.registration);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Register an agent</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Register an agent another team runs that speaks the Agent2Agent (A2A) protocol. Flow
          authors can then give it an AI task without seeing credentials. It receives only the
          instruction, the inputs the author picks and the fields to return. Tokens, client secrets
          and custom headers are stored encrypted and are never shown again after saving.
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <AgentDetailsFields idPrefix="agent" values={form} onChange={change} />
          <div className="space-y-1.5">
            <Label htmlFor="agent-timeout">Request timeout (seconds)</Label>
            <Input
              id="agent-timeout"
              inputMode="numeric"
              value={form.timeoutSeconds}
              onChange={(event) => change({ timeoutSeconds: event.target.value })}
            />
            <p className="text-xs text-muted-foreground">
              Per request, 1–120. How long the whole task may take is set on each step.
            </p>
          </div>
        </div>
        <McpSignInFields
          idPrefix="agent-signin"
          method={form.signInMethod}
          onMethodChange={(signInMethod) => change({ signInMethod })}
          values={form.signIn}
          onValuesChange={(signIn) => change({ signIn })}
          current="none"
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="agent-headers">Custom headers (optional, one &quot;Name: value&quot; per line)</Label>
            <Textarea
              id="agent-headers"
              rows={2}
              value={form.customHeaders}
              onChange={(event) => change({ customHeaders: event.target.value })}
              placeholder="X-Api-Key: …"
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="agent-classification">Who runs this agent?</Label>
          <select
            id="agent-classification"
            className={SELECT_CLASS}
            value={form.classification}
            onChange={(event) => change({ classification: event.target.value as AgentClassificationValue })}
          >
            {CLASSIFICATION_CHOICES}
          </select>
          <p className="text-xs text-muted-foreground">
            {AGENT_CLASSIFICATION_OPTIONS.find((option) => option.value === form.classification)?.description}
          </p>
        </div>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <Button onClick={submit} disabled={register.isPending || !hasAgentDetails(form)}>
          {register.isPending ? "Registering…" : "Register agent"}
        </Button>
      </CardContent>
    </Card>
  );
}

type Panel = "details" | "credentials";

function RegisteredAgentsCard({ onChanged }: { onChanged: () => void }) {
  const agentsQuery = trpc.agent.list.useQuery();
  const [openPanel, setOpenPanel] = useState<{ id: string; panel: Panel } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [testResult, setTestResult] = useState<Record<string, string>>({});

  // Every change made on a row reports beside that row.
  const onRow = {
    onSuccess: (_data: unknown, variables: { id: string }) => {
      setRowError((current) => ({ ...current, [variables.id]: "" }));
      onChanged();
    },
    onError: (cause: { message: string }, variables: { id: string }) =>
      setRowError((current) => ({ ...current, [variables.id]: cause.message })),
  };
  const updateSettings = trpc.agent.update.useMutation(onRow);
  const setStatus = trpc.agent.setStatus.useMutation(onRow);
  const remove = trpc.agent.delete.useMutation({ ...onRow, onSettled: () => setConfirmDeleteId(null) });
  const updatePanel = trpc.agent.update.useMutation({
    onSuccess: () => {
      setOpenPanel(null);
      onChanged();
    },
  });
  const test = trpc.agent.test.useMutation({
    onSuccess: (data, variables) =>
      setTestResult((current) => ({ ...current, [variables.id]: agentTestSummary(data) })),
    onError: (cause, variables) =>
      setTestResult((current) => ({ ...current, [variables.id]: `Failed — ${cause.message}` })),
  });

  const togglePanel = (id: string, panel: Panel) => {
    updatePanel.reset();
    setOpenPanel((current) => (current?.id === id && current.panel === panel ? null : { id, panel }));
  };
  const saveTimeout = (agent: { id: string; requestTimeoutMs: number }, seconds: string) => {
    const requestTimeoutMs = secondsToTimeoutMs(seconds);
    if (requestTimeoutMs === agent.requestTimeoutMs) return;
    if (requestTimeoutMs === undefined) return onRow.onError({ message: INVALID_TIMEOUT }, agent);
    updateSettings.mutate({ id: agent.id, requestTimeoutMs });
  };
  const panelProps = {
    isSaving: updatePanel.isPending,
    error: updatePanel.error?.message ?? null,
    onCancel: () => setOpenPanel(null),
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Registered agents</CardTitle>
      </CardHeader>
      <CardContent>
        {agentsQuery.isPending ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : agentsQuery.data && agentsQuery.data.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Label</TableHead>
                <TableHead>Agent Card</TableHead>
                <TableHead>Run by</TableHead>
                <TableHead>Timeout</TableHead>
                <TableHead>Credential</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {agentsQuery.data.map((agent) => (
                <Fragment key={agent.id}>
                  <TableRow>
                    <TableCell className="font-medium">{agent.label}</TableCell>
                    <TableCell className="font-mono text-xs">{agent.cardUrl}</TableCell>
                    <TableCell className="space-y-1">
                      <Badge variant={agent.classification === "external" ? "outline" : "default"}>
                        {agent.classification === "external" ? "External" : "Internal"}
                      </Badge>
                      <select
                        aria-label={`Who runs ${agent.label}`}
                        className={`${SELECT_CLASS} min-w-28`}
                        value={agent.classification}
                        disabled={updateSettings.isPending}
                        onChange={(event) =>
                          updateSettings.mutate({
                            id: agent.id,
                            classification: event.target.value as AgentClassificationValue,
                          })
                        }
                      >
                        {CLASSIFICATION_CHOICES}
                      </select>
                      {rowError[agent.id] ? <p className="text-xs text-destructive">{rowError[agent.id]}</p> : null}
                    </TableCell>
                    <TableCell>
                      <Input
                        aria-label={`Timeout in seconds for ${agent.label}`}
                        className="w-20"
                        inputMode="numeric"
                        defaultValue={timeoutMsToSeconds(agent.requestTimeoutMs)}
                        onBlur={(event) => saveTimeout(agent, event.target.value)}
                      />
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{credentialSummary(agent)}</TableCell>
                    <TableCell>
                      <Badge variant={agent.status === "active" ? "default" : "outline"}>{agent.status}</Badge>
                      {testResult[agent.id] ? (
                        <span role="status" className="ml-2 text-xs text-muted-foreground">
                          {testResult[agent.id]}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right [&>*+*]:ml-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => test.mutate({ id: agent.id })}
                        disabled={test.isPending}
                      >
                        Test
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => togglePanel(agent.id, "details")}>
                        Details
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => togglePanel(agent.id, "credentials")}>
                        Credentials
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={setStatus.isPending}
                        onClick={() =>
                          setStatus.mutate({ id: agent.id, status: agent.status === "active" ? "disabled" : "active" })
                        }
                      >
                        {agent.status === "active" ? "Disable" : "Enable"}
                      </Button>
                      {confirmDeleteId === agent.id ? (
                        <>
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={() => remove.mutate({ id: agent.id })}
                            disabled={remove.isPending}
                          >
                            {remove.isPending ? "Deleting…" : "Confirm"}
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setConfirmDeleteId(null)}
                            disabled={remove.isPending}
                          >
                            Cancel
                          </Button>
                        </>
                      ) : (
                        <Button variant="outline" size="sm" onClick={() => setConfirmDeleteId(agent.id)}>
                          Delete
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                  {openPanel?.id === agent.id ? (
                    <TableRow>
                      <TableCell colSpan={7}>
                        {openPanel.panel === "details" ? (
                          <AgentDetailsEditor
                            agent={agent}
                            {...panelProps}
                            onSave={(details) => updatePanel.mutate({ id: agent.id, ...details })}
                          />
                        ) : (
                          <ConnectionCredentialsEditor
                            connection={agent}
                            {...panelProps}
                            onSave={(change) => updatePanel.mutate({ id: agent.id, ...change })}
                          />
                        )}
                      </TableCell>
                    </TableRow>
                  ) : null}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="text-sm text-muted-foreground">No agents registered yet.</p>
        )}
      </CardContent>
    </Card>
  );
}

export function AdminAgentsContent() {
  const utils = trpc.useUtils();
  const switchedOn = trpc.featureFlag.isAdminSurfaceEnabled.useQuery({ key: "a2a_agents" });
  const invalidate = () => void utils.agent.list.invalidate();

  if (switchedOn.data === false) {
    return (
      <div className="container py-8">
        <p className="text-sm text-muted-foreground">
          Using agents is switched off. Turn on <code>a2a_agents</code> under Flags to register one.
        </p>
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto">
      <div className="container space-y-6 py-8">
        <RegisterAgentCard onRegistered={invalidate} />
        {switchedOn.data === true ? <RegisteredAgentsCard onChanged={invalidate} /> : null}
      </div>
    </div>
  );
}
