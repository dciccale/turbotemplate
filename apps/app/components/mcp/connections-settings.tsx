"use client";

import { api } from "@turbotemplate/backend/api";
import type { Id } from "@turbotemplate/backend/dataModel";
import { Badge } from "@turbotemplate/ui/components/ui/badge";
import { Button } from "@turbotemplate/ui/components/ui/button";
import { Checkbox } from "@turbotemplate/ui/components/ui/checkbox";
import { Input } from "@turbotemplate/ui/components/ui/input";
import { Label } from "@turbotemplate/ui/components/ui/label";
import { useAction, useMutation, useQuery } from "convex/react";
import { Copy, KeyRound, Link2, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { toast } from "sonner";

type Scope = "read:profile" | "read:items" | "write:items";
const SCOPES: readonly Scope[] = ["read:profile", "read:items", "write:items"];

function scopeKey(
  scope: Scope,
): "scopeReadProfile" | "scopeReadItems" | "scopeWriteItems" {
  switch (scope) {
    case "read:profile":
      return "scopeReadProfile";
    case "read:items":
      return "scopeReadItems";
    case "write:items":
      return "scopeWriteItems";
    default: {
      const exhaustive: never = scope;
      return exhaustive;
    }
  }
}

export function ConnectionsSettings() {
  const t = useTranslations("mcp");
  const nameId = useId();
  const tokens = useQuery(api.gateway.tokens.list) ?? [];
  const grants = useQuery(api.gateway.oauth.listGrants) ?? [];
  const createToken = useAction(api.gateway.tokens.create);
  const revokeToken = useMutation(api.gateway.tokens.revoke);
  const disconnectGrant = useMutation(api.gateway.oauth.disconnectGrant);

  const [tokenName, setTokenName] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<Scope[]>([
    "read:profile",
    "read:items",
  ]);
  const [creating, setCreating] = useState(false);
  const [createdToken, setCreatedToken] = useState<string | null>(null);

  function toggleScope(scope: Scope) {
    setSelectedScopes((current) =>
      current.includes(scope)
        ? current.filter((item) => item !== scope)
        : [...current, scope],
    );
  }

  async function handleCreateToken(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = tokenName.trim();
    if (!trimmed || selectedScopes.length === 0 || creating) return;
    setCreating(true);
    try {
      const created = await createToken({
        name: trimmed,
        scopes: selectedScopes,
        expiresInDays: 90,
      });
      setCreatedToken(created.token);
      setTokenName("");
      toast.success(t("tokenCreated"));
    } catch {
      toast.error(t("tokenCreateError"));
    } finally {
      setCreating(false);
    }
  }

  async function handleRevokeToken(tokenId: Id<"gatewayApiTokens">) {
    try {
      await revokeToken({ tokenId });
      toast.success(t("tokenRevoked"));
    } catch {
      toast.error(t("tokenRevokeError"));
    }
  }

  async function handleDisconnect(grantId: Id<"gatewayOauthGrants">) {
    try {
      await disconnectGrant({ grantId });
      toast.success(t("appDisconnected"));
    } catch {
      toast.error(t("appDisconnectError"));
    }
  }

  const activeGrants = grants.filter((grant) => grant.connected);
  const activeTokens = tokens.filter((token) => token.revokedAt === undefined);

  return (
    <>
      <section
        aria-labelledby="mcp-apps-title"
        className="overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm"
      >
        <div className="flex items-center gap-3 border-b px-5 py-4 sm:px-6">
          <div className="flex size-9 items-center justify-center rounded-lg border bg-muted/50">
            <Link2
              className="size-4 text-muted-foreground"
              aria-hidden="true"
            />
          </div>
          <div>
            <h2 id="mcp-apps-title" className="text-sm font-semibold">
              {t("connectedAppsTitle")}
            </h2>
            <p className="text-xs text-muted-foreground">
              {t("connectedAppsDescription")}
            </p>
          </div>
        </div>
        <div className="p-5 sm:p-6">
          {activeGrants.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("noConnectedApps")}
            </p>
          ) : (
            <ul className="divide-y">
              {activeGrants.map((grant) => (
                <li
                  key={grant.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-medium">{grant.clientName}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {grant.scopes.map((scope) => (
                        <Badge key={scope} variant="outline">
                          {t(scopeKey(scope))}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void handleDisconnect(grant.id)}
                  >
                    {t("disconnect")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section
        aria-labelledby="mcp-tokens-title"
        className="overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm"
      >
        <div className="flex items-center gap-3 border-b px-5 py-4 sm:px-6">
          <div className="flex size-9 items-center justify-center rounded-lg border bg-muted/50">
            <KeyRound
              className="size-4 text-muted-foreground"
              aria-hidden="true"
            />
          </div>
          <div>
            <h2 id="mcp-tokens-title" className="text-sm font-semibold">
              {t("apiTokensTitle")}
            </h2>
            <p className="text-xs text-muted-foreground">
              {t("apiTokensDescription")}
            </p>
          </div>
        </div>
        <div className="space-y-6 p-5 sm:p-6">
          {createdToken && (
            <div className="space-y-2 rounded-lg border border-brand/40 bg-brand/5 p-3">
              <p className="text-xs font-medium text-brand-ink">
                {t("copyOnceNotice")}
              </p>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 overflow-x-auto rounded bg-muted px-2 py-1 font-mono text-xs">
                  {createdToken}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard.writeText(createdToken);
                    toast.success(t("tokenCopied"));
                  }}
                >
                  <Copy className="size-3.5" aria-hidden="true" />
                  {t("copyToken")}
                </Button>
              </div>
            </div>
          )}

          <form onSubmit={handleCreateToken} className="space-y-4">
            <div className="grid gap-2">
              <Label htmlFor={nameId}>{t("tokenNameLabel")}</Label>
              <Input
                id={nameId}
                value={tokenName}
                onChange={(event) => setTokenName(event.currentTarget.value)}
                placeholder={t("tokenNamePlaceholder")}
                maxLength={80}
                required
              />
            </div>
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">
                {t("tokenScopesLabel")}
              </p>
              <div className="flex flex-wrap gap-4">
                {SCOPES.map((scope) => {
                  const scopeId = `${nameId}-${scope}`;
                  return (
                    <div key={scope} className="flex items-center gap-2">
                      <Checkbox
                        id={scopeId}
                        checked={selectedScopes.includes(scope)}
                        onCheckedChange={() => toggleScope(scope)}
                      />
                      <Label htmlFor={scopeId} className="font-normal">
                        {t(scopeKey(scope))}
                      </Label>
                    </div>
                  );
                })}
              </div>
            </div>
            <Button
              type="submit"
              disabled={
                creating || !tokenName.trim() || selectedScopes.length === 0
              }
            >
              {creating ? t("creatingToken") : t("createToken")}
            </Button>
          </form>

          {activeTokens.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("noApiTokens")}</p>
          ) : (
            <ul className="divide-y border-t pt-4">
              {activeTokens.map((token) => (
                <li
                  key={token.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium">{token.name}</p>
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                        {token.tokenPrefix}
                      </code>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {token.scopes.map((scope) => (
                        <Badge key={scope} variant="outline">
                          {t(scopeKey(scope))}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void handleRevokeToken(token.id)}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    {t("revoke")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </>
  );
}
