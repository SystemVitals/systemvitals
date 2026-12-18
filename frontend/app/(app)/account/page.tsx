"use client";
import { useState } from "react";
import { useMutation } from "@apollo/client/react";
import { Check, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { SET_PASSWORD } from "@/lib/queries";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConnectedAppsSection } from "@/components/app/connected-apps";
import { PersonalAccessTokensSection } from "@/components/app/personal-access-tokens";
import { GoogleMark } from "@/components/brand/google-mark";
import { PageHeader } from "@/components/app/page-header";

export default function AccountPage() {
  const { user, refetchMe } = useAuth();
  const [setPassword, { loading }] = useMutation(SET_PASSWORD);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const hasPassword = user?.hasPassword ?? false;
  const googleLinked = user?.googleLinked ?? false;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await setPassword({
        variables: {
          newPassword,
          currentPassword: hasPassword ? currentPassword : null,
        },
      });
      setCurrentPassword("");
      setNewPassword("");
      await refetchMe();
      setSuccessMessage(
        hasPassword ? "Your password has been changed." : "Your password is set."
      );
    } catch {
      setErrorMessage(
        hasPassword
          ? "We couldn't change your password. Check your current password and try again."
          : "We couldn't set your password. Please try again."
      );
    }
  }

  return (
    <div className="max-w-3xl space-y-10">
      <PageHeader
        title="Account"
        description={
          <>
            Signed in as <span className="font-medium text-foreground">{user?.email}</span>
          </>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>Security</CardTitle>
          <CardDescription>How you sign in to SystemVitals.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <ul className="space-y-2 text-sm">
            <li className="flex items-center gap-2">
              {googleLinked ? (
                <Check className="h-4 w-4 text-primary" aria-label="Connected" />
              ) : (
                <X className="h-4 w-4 text-muted-foreground" aria-label="Not connected" />
              )}
              <GoogleMark className="h-4 w-4" />
              <span>Google</span>
              <span className="text-muted-foreground">
                {googleLinked ? "connected" : "not connected"}
              </span>
            </li>
            <li className="flex items-center gap-2">
              {hasPassword ? (
                <Check className="h-4 w-4 text-primary" aria-label="Set" />
              ) : (
                <X className="h-4 w-4 text-muted-foreground" aria-label="Not set" />
              )}
              <span>Password</span>
              <span className="text-muted-foreground">
                {hasPassword ? "set" : "not set"}
              </span>
            </li>
          </ul>

          <form onSubmit={handleSubmit} className="max-w-md space-y-4">
            {hasPassword && (
              <div className="space-y-2">
                <Label htmlFor="currentPassword">Current password</Label>
                <Input
                  id="currentPassword"
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                />
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="newPassword">New password</Label>
              <Input
                id="newPassword"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                minLength={8}
                autoComplete="new-password"
              />
              <p className="text-xs text-muted-foreground">Minimum 8 characters.</p>
            </div>
            <Button type="submit" disabled={loading}>
              {hasPassword ? "Change password" : "Set password"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <ConnectedAppsSection />

      <PersonalAccessTokensSection />

      <Dialog open={!!errorMessage} onOpenChange={() => setErrorMessage(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Couldn&apos;t save your password</DialogTitle>
            <DialogDescription>{errorMessage}</DialogDescription>
          </DialogHeader>
          <Button onClick={() => setErrorMessage(null)}>Dismiss</Button>
        </DialogContent>
      </Dialog>

      <Dialog open={!!successMessage} onOpenChange={() => setSuccessMessage(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Password saved</DialogTitle>
            <DialogDescription>{successMessage}</DialogDescription>
          </DialogHeader>
          <Button onClick={() => setSuccessMessage(null)}>Done</Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
