"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { OidcForm } from "./oidc-settings-model";

interface OidcSettingsFieldsProps {
  form: OidcForm;
  onChange: (form: OidcForm) => void;
  redirectUri: string;
  secretStored: boolean;
  // Null when the deployment lets the admin choose any https issuer.
  allowedIssuers: readonly string[] | null;
}

/**
 * The OpenID Connect block of the authentication dialog, shown when the method
 * is ticked — the same shape as the Entra block beside it.
 */
export function OidcSettingsFields({
  form,
  onChange,
  redirectUri,
  secretStored,
  allowedIssuers,
}: OidcSettingsFieldsProps) {
  const update = (field: keyof OidcForm) => (event: React.ChangeEvent<HTMLInputElement>) =>
    onChange({ ...form, [field]: event.target.value });

  return (
    <div className="space-y-4" data-testid="auth-oidc-fields">
      <hr className="border-[#e7e3db]" />
      <p className="rounded-md border border-[#e7e3db] bg-[#faf9f7] p-3 text-xs text-muted-foreground">
        Register Wayfinder as a confidential web client with your identity provider and add the
        redirect URI below. Sign-in only links to accounts that already exist here, matched on a
        verified email address.
      </p>
      <div className="space-y-1">
        <Label htmlFor="auth-oidc-redirect">Redirect URI (read-only)</Label>
        <Input
          id="auth-oidc-redirect"
          value={redirectUri}
          readOnly
          className="font-mono text-xs"
          onFocus={(event) => event.currentTarget.select()}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="auth-oidc-issuer">Issuer URL</Label>
        <p className="text-xs text-muted-foreground">
          {allowedIssuers
            ? `This deployment only accepts: ${allowedIssuers.join(", ")}`
            : "The provider's issuer, as in its discovery document. Must be https."}
        </p>
        <Input
          id="auth-oidc-issuer"
          value={form.issuer}
          onChange={update("issuer")}
          placeholder="https://login.example.com"
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="auth-oidc-client">Client ID</Label>
        <Input id="auth-oidc-client" value={form.clientId} onChange={update("clientId")} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="auth-oidc-secret">Client secret</Label>
        <p className="text-xs text-muted-foreground">Leave blank to keep the stored secret.</p>
        <Input
          id="auth-oidc-secret"
          type="password"
          value={form.clientSecret}
          onChange={update("clientSecret")}
          placeholder={secretStored ? "•••••• (unchanged)" : ""}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="auth-oidc-scopes">Extra scopes (optional)</Label>
        <p className="text-xs text-muted-foreground">
          Added to openid, email and profile. Separate with spaces or commas.
        </p>
        <Input id="auth-oidc-scopes" value={form.scopes} onChange={update("scopes")} placeholder="groups" />
      </div>
      <div className="space-y-1">
        <Label htmlFor="auth-oidc-label">Button label</Label>
        <p className="text-xs text-muted-foreground">
          The sign-in button reads &ldquo;Sign in with {form.displayName.trim() || "SSO"}&rdquo;.
        </p>
        <Input
          id="auth-oidc-label"
          value={form.displayName}
          onChange={update("displayName")}
          maxLength={40}
          placeholder="SSO"
        />
      </div>
    </div>
  );
}
