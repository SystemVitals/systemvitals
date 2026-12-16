"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { Menu, LogOut, Shield, Plug } from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { DownCheckMenu } from "@/components/app/down-check-menu";
import { DownChecksProvider } from "@/lib/down-checks";
import { OrgProvider } from "@/lib/org-context";
import { AppNavSections, AppSidebar, isNavActive, navLinkClass } from "@/components/app/sidebar";
import { OrgSwitcher } from "@/components/app/org-switcher";
import { ImpersonationBanner } from "@/components/app/impersonation-banner";
import { Wordmark } from "@/components/brand/wordmark";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

function MobileDrawer({
  open,
  onClose,
  onSwitch,
}: {
  open: boolean;
  onClose: () => void;
  onSwitch: () => void;
}) {
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const isAdmin = user?.isAdmin ?? false;

  function handleLogout() {
    onClose();
    logout();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
    >
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col pt-9 gap-4 overflow-y-auto">
        <DialogTitle className="sr-only">Navigation menu</DialogTitle>
        <div className="-mx-2 border-b pb-3">
          <OrgSwitcher onSwitch={onSwitch} />
        </div>
        <nav aria-label="Main">
          <AppNavSections onNavigate={onClose} />
        </nav>
        {isAdmin && (
          <div className="border-t pt-3">
            <Link
              href="/admin"
              onClick={onClose}
              className={navLinkClass(isNavActive(pathname, "/admin"))}
            >
              <Shield className="h-4 w-4 shrink-0" />
              Admin
            </Link>
          </div>
        )}
        <div className="border-t pt-4 flex flex-col gap-2">
          {user?.email && <p className="truncate text-xs text-muted-foreground px-3">{user.email}</p>}
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start gap-2 text-muted-foreground hover:text-foreground"
            onClick={handleLogout}
          >
            <LogOut className="h-4 w-4" />
            Sign out
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const redirectingRef = useRef(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (loading || user || redirectingRef.current) return;

    redirectingRef.current = true;
    const { pathname, search, hash } = window.location;
    const anchor =
      (pathname === "/account" && hash === "#personal-access-tokens") ||
      (pathname === "/agents" && hash === "#connect")
        ? hash
        : "";
    const nextPath = `${pathname}${search}${anchor}`;
    router.replace(`/login?next=${encodeURIComponent(nextPath)}`);
  }, [loading, user, router]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p role="status" className="text-sm text-muted-foreground">
          Loading…
        </p>
      </div>
    );
  }

  if (!user) {
    return null;
  }

  function switchWorkspace() {
    setDrawerOpen(false);
    // A check URL stays bound to its original workspace. Never leave a
    // different organization's check on screen after an explicit switch.
    if (
      pathname === "/overview" ||
      pathname === "/agents" ||
      pathname.startsWith("/checks/") ||
      user?.organizations?.some((org) => pathname.startsWith(`/${org.slug}/`))
    ) {
      router.push("/dashboard");
    }
  }

  return (
    <OrgProvider key={user.id}>
      <DownChecksProvider>
        <ImpersonationBanner />
        <div className="min-h-dvh">
          <a
            className="sr-only focus:not-sr-only focus:fixed focus:z-50 focus:bg-card focus:p-3"
            href="#content"
          >
            Skip to content
          </a>
          <div className="hidden lg:block">
            <AppSidebar onSwitch={switchWorkspace} />
          </div>
          <div className="lg:ml-64">
            <header className="sticky top-0 z-30 flex min-h-16 items-center gap-2 border-b bg-card/95 px-3 backdrop-blur sm:gap-4 sm:px-8">
              <Wordmark
                href="/dashboard"
                className="mr-auto text-base min-[380px]:text-lg lg:hidden max-[365px]:[&>span]:sr-only"
              />
              <Link
                href="/agents#connect"
                className="ml-auto hidden items-center gap-2 text-sm font-medium text-muted-foreground hover:text-primary sm:flex"
              >
                <Plug className="size-4" aria-hidden />
                Connect AI agents
              </Link>
              <div className="hidden h-5 w-px bg-border sm:block" />
              <DownCheckMenu />
              <Button
                variant="ghost"
                size="icon"
                aria-label="Menu"
                className="lg:hidden"
                onClick={() => setDrawerOpen(true)}
              >
                <Menu className="size-5" />
              </Button>
            </header>
            <main id="content" className="mx-auto w-full max-w-[1320px] p-4 sm:p-8 xl:p-10">
              {children}
            </main>
          </div>
          <MobileDrawer
            onSwitch={switchWorkspace}
            open={drawerOpen}
            onClose={() => setDrawerOpen(false)}
          />
        </div>
      </DownChecksProvider>
    </OrgProvider>
  );
}
