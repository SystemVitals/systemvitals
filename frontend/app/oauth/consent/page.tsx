"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery } from "@apollo/client/react";
import { useAuth } from "@/lib/auth-context";
import {
  APPROVE_OAUTH_AUTHORIZATION,
  DENY_OAUTH_AUTHORIZATION,
  OAUTH_AUTHORIZATION_REQUEST,
} from "@/lib/queries";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const EXPIRED_ERROR = "Authorization request expired";
const EXPIRED_COPY =
  "This sign-in link has expired. Start again from Claude or ChatGPT.";

// The binding cookie lives on the API host, so every operation sends it.
const WITH_COOKIE = { fetchOptions: { credentials: "include" as const } };

interface AuthorizationRequest {
  id: string;
  clientName: string;
  clientHost: string;
}

interface Redirect {
  redirectUrl: string;
}

function ConsentContent() {
  const router = useRouter();
  const params = useSearchParams();
  const requestId = params.get("request");
  const { user, loading: authLoading } = useAuth();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  // Latch: after a decision succeeds, no further mutation may fire.
  const submitted = useRef(false);
  const [decided, setDecided] = useState(false);

  useEffect(() => {
    if (authLoading || user) return;
    const here = `/oauth/consent?request=${requestId ?? ""}`;
    router.replace(`/login?next=${encodeURIComponent(here)}`);
  }, [authLoading, user, requestId, router]);

  const { data, loading, error } = useQuery<{
    oauthAuthorizationRequest: AuthorizationRequest;
  }>(OAUTH_AUTHORIZATION_REQUEST, {
    variables: { id: requestId ?? "" },
    skip: authLoading || !user || !requestId,
    fetchPolicy: "network-only",
    context: WITH_COOKIE,
  });

  const [approve, approveState] = useMutation<{
    approveOAuthAuthorization: Redirect;
  }>(APPROVE_OAUTH_AUTHORIZATION);
  const [deny, denyState] = useMutation<{ denyOAuthAuthorization: Redirect }>(
    DENY_OAUTH_AUTHORIZATION,
  );
  const busy = approveState.loading || denyState.loading || decided;

  async function decide(kind: "approve" | "deny") {
    if (submitted.current) return;
    const options = {
      variables: { id: requestId ?? "" },
      fetchPolicy: "no-cache" as const,
      context: WITH_COOKIE,
    };
    try {
      const result =
        kind === "approve"
          ? (await approve(options)).data?.approveOAuthAuthorization
          : (await deny(options)).data?.denyOAuthAuthorization;
      if (!result?.redirectUrl) throw new Error("missing redirect");
      const { protocol } = new URL(result.redirectUrl);
      if (protocol !== "https:" && protocol !== "http:") {
        throw new Error(EXPIRED_ERROR);
      }
      submitted.current = true;
      setDecided(true);
      // The target is another origin (Claude/ChatGPT), so a full navigation.
      window.location.assign(result.redirectUrl);
    } catch (e) {
      if (e instanceof Error && e.message.includes(EXPIRED_ERROR)) {
        setExpired(true);
      } else {
        setErrorMessage("Something went wrong. Please try again.");
      }
    }
  }

  const request = data?.oauthAuthorizationRequest;
  const isExpired =
    expired ||
    !requestId ||
    (!!error && error.message.includes(EXPIRED_ERROR));

  let body: React.ReactNode;
  if (authLoading || !user || (loading && !request && !isExpired)) {
    body = (
      <p className="text-sm text-muted-foreground">Loading…</p>
    );
  } else if (isExpired) {
    body = <p className="text-sm text-muted-foreground">{EXPIRED_COPY}</p>;
  } else if (error || !request) {
    body = (
      <p className="text-sm text-muted-foreground">
        Something went wrong. Please try again.
      </p>
    );
  } else {
    body = (
      <>
        <p className="text-sm">
          <strong>{`${request.clientName} (${request.clientHost})`}</strong>{" "}
          wants to connect to your SystemVitals account.
        </p>
        <p className="text-sm text-muted-foreground">
          Read check status, outage evidence and uptime across all
          organizations you belong to.
        </p>
        <p className="text-sm text-muted-foreground">
          Cannot see check URLs, secrets or runbooks, and cannot change
          anything.
        </p>
        <p className="text-sm text-muted-foreground">
          {`Only approve if you just started connecting SystemVitals from ${request.clientName}.`}
        </p>
      </>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md items-center p-4">
      <Card className="w-full">
        <CardHeader>
          <CardTitle>Connect to SystemVitals</CardTitle>
          {request && !isExpired && (
            <CardDescription>Review this request before approving.</CardDescription>
          )}
        </CardHeader>
        <CardContent className="space-y-3">{body}</CardContent>
        {user && request && !isExpired && !error && (
          <CardFooter className="flex gap-2">
            <Button
              variant="outline"
              className="flex-1"
              disabled={busy}
              onClick={() => void decide("deny")}
            >
              {denyState.loading ? "Denying…" : "Deny"}
            </Button>
            <Button
              className="flex-1"
              disabled={busy}
              onClick={() => void decide("approve")}
            >
              {approveState.loading ? "Approving…" : "Approve"}
            </Button>
          </CardFooter>
        )}
      </Card>

      <Dialog open={!!errorMessage} onOpenChange={() => setErrorMessage(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Could not complete the request</DialogTitle>
            <DialogDescription>{errorMessage}</DialogDescription>
          </DialogHeader>
          <Button onClick={() => setErrorMessage(null)}>Dismiss</Button>
        </DialogContent>
      </Dialog>
    </main>
  );
}

export default function ConsentPage() {
  // useSearchParams() bails out of static rendering without Suspense.
  return (
    <Suspense fallback={null}>
      <ConsentContent />
    </Suspense>
  );
}
