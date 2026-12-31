"use client";

import { api } from "@turbotemplate/backend/api";
import { Badge } from "@turbotemplate/ui/components/ui/badge";
import { Button } from "@turbotemplate/ui/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@turbotemplate/ui/components/ui/card";
import { useAction, useMutation } from "convex/react";
import { ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

type ReviewState =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | {
      kind: "ready";
      clientName: string;
      redirectUri: string;
      scopes: ("read:profile" | "read:items" | "write:items")[];
    }
  | { kind: "approved" }
  | { kind: "denied" };

function scopeTranslationKey(
  scope: "read:profile" | "read:items" | "write:items",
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

export function ConnectConsent({ request }: { request: string | null }) {
  const t = useTranslations("mcp");
  const review = useMutation(api.gateway.oauth.reviewConnection);
  const decide = useAction(api.gateway.oauth.decideConnection);
  const [state, setState] = useState<ReviewState>(
    request ? { kind: "loading" } : { kind: "unavailable" },
  );
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!request) {
      setState({ kind: "unavailable" });
      return;
    }
    let active = true;
    review({ request })
      .then((data) => {
        if (!active) return;
        if (!data) {
          setState({ kind: "unavailable" });
          return;
        }
        setState({
          kind: "ready",
          clientName: data.clientName,
          redirectUri: data.redirectUri,
          scopes: data.scopes,
        });
      })
      .catch(() => {
        if (active) setState({ kind: "unavailable" });
      });
    return () => {
      active = false;
    };
  }, [request, review]);

  async function handleDecision(allow: boolean) {
    if (!request || state.kind !== "ready" || pending) return;
    setPending(true);
    setFailed(false);
    try {
      const { redirectUrl } = await decide({
        request,
        decision: allow
          ? { kind: "approve", scopes: state.scopes }
          : { kind: "deny" },
      });
      setState({ kind: allow ? "approved" : "denied" });
      window.location.assign(redirectUrl);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col px-4 py-8">
      <Card>
        <CardHeader>
          <div className="mb-2 flex size-10 items-center justify-center rounded-lg border bg-muted/50">
            <ShieldCheck className="size-5 text-brand-ink" aria-hidden="true" />
          </div>
          <CardTitle>{t("connectTitle")}</CardTitle>
          <CardDescription>{t("connectDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {state.kind === "loading" && (
            <p role="status" className="text-sm text-muted-foreground">
              {t("loadingRequest")}
            </p>
          )}
          {state.kind === "unavailable" && (
            <p role="alert" className="text-sm text-destructive">
              {t("requestUnavailable")}
            </p>
          )}
          {state.kind === "approved" && (
            <p role="status" className="text-sm text-muted-foreground">
              {t("requestApproved")}
            </p>
          )}
          {state.kind === "denied" && (
            <p role="status" className="text-sm text-muted-foreground">
              {t("requestDenied")}
            </p>
          )}
          {state.kind === "ready" && (
            <>
              <p className="text-sm font-medium">
                {t("clientRequestsAccess", { client: state.clientName })}
              </p>
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">
                  {t("requestedPermissions")}
                </p>
                <div className="flex flex-wrap gap-2">
                  {state.scopes.map((scope) => (
                    <Badge key={scope} variant="secondary">
                      {t(scopeTranslationKey(scope))}
                    </Badge>
                  ))}
                </div>
              </div>
              <div className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
                <p className="font-medium text-foreground">
                  {t("redirectHost", {
                    host: new URL(state.redirectUri).host,
                  })}
                </p>
                <p className="mt-1 break-all">{state.redirectUri}</p>
              </div>
              <p className="text-xs text-muted-foreground">
                {t("revokeAnytime")}
              </p>
              {failed && (
                <p role="alert" className="text-sm text-destructive">
                  {t("decisionFailed")}
                </p>
              )}
            </>
          )}
        </CardContent>
        {state.kind === "ready" && (
          <CardFooter className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => void handleDecision(false)}
            >
              {t("deny")}
            </Button>
            <Button
              type="button"
              disabled={pending}
              onClick={() => void handleDecision(true)}
            >
              {t("allow")}
            </Button>
          </CardFooter>
        )}
      </Card>
    </div>
  );
}
