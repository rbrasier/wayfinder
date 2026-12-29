"use client";

import { Fragment, useState } from "react";
import {
  AGENT_CLASSIFICATION_OPTIONS,
  agentChangeFrom,
  agentFormFrom,
  agentTestSummary,
  type AgentChange,
  type AgentClassificationValue,
  type AgentForm,
  type SavedAgent,
} from "@/components/admin/agent-form-model";
import { credentialSummary } from "@/components/admin/mcp-server-form-model";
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

interface AgentFormFieldsProps {
  idPrefix: string;
  // The agent being changed, or null while registering a new one.
  agent: SavedAgent | null;
  submitLabel: string;
  isSaving: boolean;
  error: string | null;
  onSubmit: (change: AgentChange) => void;
  onCancel?: () => void;
}

function AgentFormFields({ idPrefix, agent, submitLabel, isSaving, error, onSubmit, onCancel }: AgentFormFieldsProps) {
  const [form, setForm] = useState<AgentForm>(() => agentFormFrom(agent));
  const [problem, setProblem] = useState<string | null>(null);
  const set = <K extends keyof AgentForm>(key: K, value: AgentForm[K]) =>
    setForm((current) => ({ ...current, [key]: value }));
  const fieldId = (field: string) => `${idPrefix}-${field}`;

  const submit = () => {
    const built = agentChangeFrom(form, agent);
    setProblem(built.problem);
    if (built.change) onSubmit(built.change);
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={fieldId("label")}>Name</Label>
          <Input id={fieldId("label")} value={form.label} onChange={(event) => set("label", event.target.value)} placeholder="Fraud risk check" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={fieldId("card-url")}>Agent Card address</Label>
          <Input
            id={fieldId("card-url")}
            value={form.cardUrl}
            onChange={(event) => set("cardUrl", event.target.value)}
            placeholder="https://agent.example.com/.well-known/agent-card.json"
          />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor={fieldId("description")}>What it does (shown to flow authors)</Label>
          <Textarea id={fieldId("description")} rows={2} value={form.description} onChange={(event) => set("description", event.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={fieldId("classification")}>Who runs this agent?</Label>
          <select
            id={fieldId("classification")}
            className={SELECT_CLASS}
            value={form.classification}
            onChange={(event) => set("classification", event.target.value as AgentClassificationValue)}
          >
            {AGENT_CLASSIFICATION_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">
            {AGENT_CLASSIFICATION_OPTIONS.find((option) => option.value === form.classification)?.description}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={fieldId("timeout")}>Request timeout (seconds)</Label>
          <Input
            id={fieldId("timeout")}
            inputMode="numeric"
            value={form.timeoutSeconds}
            onChange={(event) => set("timeoutSeconds", event.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Per request, 1–120. How long the whole task may take is set on each step.
          </p>
        </div>
      </div>
      <McpSignInFields
        idPrefix={fieldId("signin")}
        method={form.signInMethod}
        onMethodChange={(method) => set("signInMethod", method)}
        values={form.signIn}
        onValuesChange={(values) => set("signIn", values)}
        current={agent ? agentFormFrom(agent).signInMethod : "none"}
      />
      <div className="space-y-1.5">
        <Label htmlFor={fieldId("headers")}>
          {agent ? "Replace custom headers" : "Custom headers"} (optional, one &quot;Name: value&quot; per line)
        </Label>
        <Textarea
          id={fieldId("headers")}
          rows={2}
          value={form.customHeaders}
          onChange={(event) => set("customHeaders", event.target.value)}
          placeholder="X-Api-Key: …"
        />
      </div>
      {(problem ?? error) ? <p className="text-sm text-destructive">{problem ?? error}</p> : null}
      <div className="space-x-2">
        <Button onClick={submit} disabled={isSaving}>
          {isSaving ? "Saving…" : submitLabel}
        </Button>
        {onCancel ? (
          <Button variant="ghost" onClick={onCancel} disabled={isSaving}>
            Cancel
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function AdminAgentsContent() {
  const utils = trpc.useUtils();
  const switchedOn = trpc.featureFlag.isAdminSurfaceEnabled.useQuery({ key: "a2a_agents" });
  const agentsQuery = trpc.agent.list.useQuery(undefined, { enabled: switchedOn.data === true });
  // Remounts the form empty once an agent has been saved.
  const [registeredCount, setRegisteredCount] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [rowNote, setRowNote] = useState<Record<string, string>>({});

  const invalidate = () => void utils.agent.list.invalidate();
  const noteOn = (id: string, note: string) => setRowNote((current) => ({ ...current, [id]: note }));

  const register = trpc.agent.register.useMutation({
    onSuccess: () => {
      setRegisteredCount((count) => count + 1);
      invalidate();
    },
  });
  const update = trpc.agent.update.useMutation({
    onSuccess: () => {
      setEditingId(null);
      invalidate();
    },
  });
  const setStatus = trpc.agent.setStatus.useMutation({
    onSuccess: invalidate,
    onError: (cause, variables) => noteOn(variables.id, cause.message),
  });
  const remove = trpc.agent.delete.useMutation({
    onSuccess: invalidate,
    onError: (cause, variables) => noteOn(variables.id, cause.message),
    onSettled: () => setConfirmDeleteId(null),
  });
  const test = trpc.agent.test.useMutation({
    onSuccess: (data, variables) => noteOn(variables.id, agentTestSummary(data)),
    onError: (cause, variables) => noteOn(variables.id, `Failed — ${cause.message}`),
  });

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
        <Card>
          <CardHeader>
            <CardTitle>Register an agent</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Register an agent another team runs that speaks the Agent2Agent (A2A) protocol. Flow
              authors can then give it an AI task. It receives only the instruction, the inputs the
              author picks and the fields to return. Tokens, client secrets and custom headers are
              stored encrypted and are never shown again after saving.
            </p>
            <AgentFormFields
              key={registeredCount}
              idPrefix="agent"
              agent={null}
              submitLabel="Register agent"
              isSaving={register.isPending}
              error={register.error?.message ?? null}
              onSubmit={(change) => register.mutate(change)}
            />
          </CardContent>
        </Card>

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
                    <TableHead>Name</TableHead>
                    <TableHead>Agent Card</TableHead>
                    <TableHead>Run by</TableHead>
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
                        <TableCell>
                          <Badge variant={agent.classification === "external" ? "outline" : "default"}>
                            {agent.classification === "external" ? "External" : "Internal"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">{credentialSummary(agent)}</TableCell>
                        <TableCell className="space-y-1">
                          <Badge variant={agent.status === "active" ? "default" : "outline"}>{agent.status}</Badge>
                          {rowNote[agent.id] ? (
                            <p role="status" className="text-xs text-muted-foreground">
                              {rowNote[agent.id]}
                            </p>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-right [&>*+*]:ml-2">
                          <Button variant="outline" size="sm" onClick={() => test.mutate({ id: agent.id })} disabled={test.isPending}>
                            Test
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setEditingId((current) => (current === agent.id ? null : agent.id))}
                          >
                            Edit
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
                            <Button
                              variant="destructive"
                              size="sm"
                              disabled={remove.isPending}
                              onClick={() => remove.mutate({ id: agent.id })}
                            >
                              Confirm delete
                            </Button>
                          ) : (
                            <Button variant="outline" size="sm" onClick={() => setConfirmDeleteId(agent.id)}>
                              Delete
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                      {editingId === agent.id ? (
                        <TableRow>
                          <TableCell colSpan={6}>
                            <AgentFormFields
                              idPrefix={`agent-${agent.id}`}
                              agent={agent}
                              submitLabel="Save changes"
                              isSaving={update.isPending}
                              error={update.error?.message ?? null}
                              onSubmit={(change) => update.mutate({ id: agent.id, ...change })}
                              onCancel={() => setEditingId(null)}
                            />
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
      </div>
    </div>
  );
}
