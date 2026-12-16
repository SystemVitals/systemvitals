"use client";

import { CircleAlert } from "lucide-react";
import { useDownChecks } from "@/lib/down-checks";
import { useOrg } from "@/lib/org-context";
import { CreateTeamDialog } from "@/components/app/create-team-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

function OrgInitial({ name }: { name: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-xs font-semibold text-primary"
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

function DownCount({ count }: { count?: number }) {
  if (!count) return null;
  return (
    <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-md bg-destructive/10 px-1.5 py-1 text-xs font-bold text-destructive tabular-nums">
      <CircleAlert className="size-3.5" aria-hidden />
      {count} down
    </span>
  );
}

export function OrgSwitcher({ onSwitch }: { onSwitch?: () => void }) {
  const { orgs, activeOrg, activeOrgId, setActiveOrgId } = useOrg();
  const { counts } = useDownChecks();
  const activeCount = activeOrgId ? counts.get(activeOrgId) : undefined;

  return (
    <div className="space-y-2 px-3">
      <p className="px-1 text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
        Workspace
      </p>
      {orgs.length >= 2 ? (
        <Select
          items={orgs.map((org) => ({ value: org.id, label: org.name }))}
          value={activeOrgId ?? undefined}
          onValueChange={(id) => {
            if (!id || id === activeOrgId) return;
            setActiveOrgId(id);
            onSwitch?.();
          }}
        >
          <SelectTrigger aria-label="Organization" className="w-full bg-card data-[size=default]:h-12">
            <SelectValue className="min-w-0" placeholder="Select organization">
              <span
                className="line-clamp-2 min-w-0 text-left leading-4 font-semibold whitespace-normal [overflow-wrap:anywhere]"
                title={activeOrg?.name}
              >
                {activeOrg?.name}
              </span>
              <DownCount count={activeCount} />
            </SelectValue>
          </SelectTrigger>
          <SelectContent
            align="start"
            alignItemWithTrigger={false}
            className="w-80 max-w-[calc(100vw-2rem)]"
          >
            {orgs.map((org) => (
              <SelectItem key={org.id} value={org.id} className="py-3">
                <span className="truncate" title={org.name}>
                  {org.name}
                </span>
                <DownCount count={counts.get(org.id)} />
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : activeOrg ? (
        <div
          className="flex min-w-0 items-center gap-2 rounded-lg border bg-card px-2 py-2.5"
          title={activeOrg.name}
        >
          <OrgInitial name={activeOrg.name} />
          <span className="truncate text-sm font-semibold">{activeOrg.name}</span>
          <DownCount count={activeCount} />
        </div>
      ) : null}
      <CreateTeamDialog
        variant="ghost"
        className="w-full justify-start text-muted-foreground hover:text-foreground"
      />
    </div>
  );
}
