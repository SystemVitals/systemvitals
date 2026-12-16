import { Check, Mail, Send, Webhook } from "lucide-react";

const ROUTES = [
  {
    name: "Email",
    detail: "on-call@example.com",
    Icon: Mail,
  },
  {
    name: "Telegram",
    detail: "Production alerts",
    Icon: Send,
  },
  {
    name: "Webhook",
    detail: "incident automation",
    Icon: Webhook,
  },
] as const;

export function NotificationRouting() {
  return (
    <section
      aria-label="Per-check notification routing"
      className="px-5 py-16 sm:px-8 lg:py-24"
    >
      <div className="mx-auto max-w-[1176px]">
        <div className="grid gap-12 lg:grid-cols-[minmax(0,0.85fr)_minmax(24rem,1.15fr)] lg:items-center lg:gap-16">
          <div>
            <p className="mb-4 font-mono text-xs font-semibold uppercase tracking-widest text-primary">
              Per-check notification routing
            </p>
            <h2
              id="notification-routing-heading"
              className="text-4xl leading-tight font-extrabold tracking-[-.045em]"
            >
              Route each check to the right channels
            </h2>
            <p className="mt-4 text-muted-foreground">
              Send database failures to your on-call team and backup alerts to a private inbox. Change destinations for each check from the dashboard.
            </p>
            <p className="mt-3 text-sm text-muted-foreground">
              Recovery is sent only when a DOWN check returns UP.
            </p>
          </div>

          <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/30 px-5 py-4">
              <div>
                <p className="font-heading font-semibold">Database API</p>
                <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                  HTTP · every minute
                </p>
              </div>
              <span className="rounded-full border border-border bg-muted px-2.5 py-1 font-mono text-xs font-semibold tracking-wide text-foreground">
                DOWN + RECOVERY
              </span>
            </div>

            <div className="px-5 py-4">
              <p className="mb-3 text-xs font-medium uppercase tracking-widest text-muted-foreground">
                Selected channels
              </p>
              <ul className="divide-y divide-border" aria-label="Selected notification channels">
                {ROUTES.map(({ name, detail, Icon }) => (
                  <li
                    key={name}
                    aria-label={name}
                    className="flex items-center gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-background">
                      <Icon className="size-4 text-primary" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {detail}
                      </span>
                    </span>
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-sm bg-primary text-primary-foreground">
                      <Check className="size-3.5" aria-hidden="true" />
                      <span className="sr-only">Selected</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
