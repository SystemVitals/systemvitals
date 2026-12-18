"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@apollo/client/react";
import { Link2Off } from "lucide-react";

import { CONNECTED_APPS, REVOKE_CONNECTED_APP } from "@/lib/queries";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatDateTime } from "@/lib/format";

interface ConnectedApp {
  id: string;
  clientName: string;
  clientHost: string;
  scope: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export function ConnectedAppsSection() {
  const { data, loading, error } = useQuery<{ connectedApps: ConnectedApp[] }>(
    CONNECTED_APPS,
    { fetchPolicy: "cache-and-network" },
  );
  const [revoke, { loading: revoking }] = useMutation(REVOKE_CONNECTED_APP, {
    refetchQueries: [{ query: CONNECTED_APPS }],
    awaitRefetchQueries: true,
  });
  const [target, setTarget] = useState<ConnectedApp | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const apps = data?.connectedApps ?? [];

  async function confirmRevoke() {
    if (!target) return;
    try {
      await revoke({ variables: { id: target.id } });
      setTarget(null);
    } catch {
      setTarget(null);
      setErrorMessage("We couldn't revoke this app's access. Please try again.");
    }
  }

  return (
    <section id="connected-apps" aria-label="Connected apps" className="scroll-mt-6">
      <Card>
        <CardHeader>
          <CardTitle>Connected apps</CardTitle>
          <CardDescription>
            Apps such as Claude and ChatGPT that can read your check status
            and outages. Revoke access at any time.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading && !data ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : error && !data ? (
            // Never "No apps connected": an app may still have access.
            <p role="alert" className="text-sm text-destructive">
              Couldn&apos;t load connected apps. Try again.
            </p>
          ) : apps.length === 0 ? (
            <p className="text-sm text-muted-foreground">No apps connected</p>
          ) : (
            <ul className="divide-y">
              {apps.map((app) => (
                <li
                  key={app.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div className="space-y-0.5 text-sm">
                    <p className="font-medium">{`${app.clientName} (${app.clientHost})`}</p>
                    <p className="text-muted-foreground">
                      Approved {formatDateTime(app.createdAt)} · Last used{" "}
                      {app.lastUsedAt ? formatDateTime(app.lastUsedAt) : "Never"}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setTarget(app)}
                    aria-label={`Revoke ${app.clientName} (${app.clientHost})`}
                  >
                    <Link2Off className="size-4" aria-hidden /> Revoke
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!target} onOpenChange={(open) => !open && !revoking && setTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revoke access?</DialogTitle>
            <DialogDescription>
              {target
                ? `${target.clientName} (${target.clientHost}) will lose access to your SystemVitals account immediately.`
                : null}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={revoking} onClick={() => setTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={revoking} onClick={() => void confirmRevoke()}>
              Revoke access
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!errorMessage} onOpenChange={() => setErrorMessage(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Couldn&apos;t revoke access</DialogTitle>
            <DialogDescription>{errorMessage}</DialogDescription>
          </DialogHeader>
          <Button onClick={() => setErrorMessage(null)}>Dismiss</Button>
        </DialogContent>
      </Dialog>
    </section>
  );
}
