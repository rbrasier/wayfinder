"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  credentialChangeFrom,
  oauthFieldsOf,
  signInMethodOf,
  type OAuthSettingsView,
  type SignInChange,
  type SignInFieldValues,
  type SignInMethod,
} from "./mcp-server-form-model";
import { McpSignInFields } from "./mcp-sign-in-fields";

interface ConnectionCredentialsEditorProps {
  // The MCP server or agent being changed.
  connection: {
    id: string;
    hasCredential: boolean;
    customHeaderNames: string[];
    oauth: OAuthSettingsView | null;
  };
  isSaving: boolean;
  error: string | null;
  // `customHeaders: null` clears the saved headers.
  onSave: (change: SignInChange & { customHeaders?: Record<string, string> | null }) => void;
  onCancel: () => void;
}

// Write-only credential entry for an existing connection: a value typed here replaces
// the saved one, and the saved values are never shown back.
export function ConnectionCredentialsEditor({
  connection,
  isSaving,
  error,
  onSave,
  onCancel,
}: ConnectionCredentialsEditorProps) {
  const current = signInMethodOf(connection);
  const [method, setMethod] = useState<SignInMethod>(current);
  const [signIn, setSignIn] = useState<SignInFieldValues>({ token: "", oauth: oauthFieldsOf(connection.oauth) });
  const [headers, setHeaders] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const hasAnySecret =
    connection.hasCredential || connection.customHeaderNames.length > 0 || connection.oauth !== null;

  const save = () => {
    const built = credentialChangeFrom(method, signIn, headers, current);
    setProblem(built.problem);
    if (built.change) onSave(built.change);
  };

  return (
    <div className="space-y-2 py-2">
      <McpSignInFields
        idPrefix={`signin-${connection.id}`}
        method={method}
        onMethodChange={setMethod}
        values={signIn}
        onValuesChange={setSignIn}
        current={current}
      />
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`headers-${connection.id}`} className="text-xs">
            Replace custom headers (one &quot;Name: value&quot; per line)
          </Label>
          <Textarea
            id={`headers-${connection.id}`}
            rows={2}
            value={headers}
            onChange={(event) => setHeaders(event.target.value)}
          />
        </div>
      </div>
      {(problem ?? error) ? <p className="text-xs text-destructive">{problem ?? error}</p> : null}
      <div className="space-x-2">
        <Button size="sm" onClick={save} disabled={isSaving}>
          {isSaving ? "Saving…" : "Save credentials"}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => onSave({ bearerToken: null, customHeaders: null, oauth: null })}
          disabled={isSaving || !hasAnySecret}
        >
          Clear saved credentials
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={isSaving}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
