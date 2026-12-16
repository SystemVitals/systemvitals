import { CalendarClock, Globe, Network } from "lucide-react";

const FEATURES = [
  {
    Icon: Globe,
    title: "Websites and APIs",
    type: "HTTP",
    body: "Check an endpoint on a schedule. Set the response code you expect and a timeout for slow requests.",
  },
  {
    Icon: Network,
    title: "Servers and databases",
    type: "TCP",
    body: "Test a connection to a host and port, from a mail server to a database.",
  },
  {
    Icon: CalendarClock,
    title: "Cron jobs and backups",
    type: "Heartbeat",
    body: "Send a ping when a job finishes. Set a grace period so a slow run has time to catch up.",
  },
];

export function FeatureGrid() {
  return (
    <section
      id="features"
      className="mx-auto grid max-w-[1240px] gap-8 px-5 py-16 sm:px-8 lg:grid-cols-[1fr_1.25fr] lg:gap-24 lg:py-24"
    >
      <div>
        <p className="mb-4 font-mono text-xs font-semibold tracking-widest text-primary uppercase">
          Check types
        </p>
        <h2 className="max-w-md text-4xl leading-tight font-extrabold tracking-[-.045em] sm:text-5xl">
          What needs to stay online?
        </h2>
        <p className="mt-5 max-w-sm leading-relaxed text-muted-foreground">
          Watch a public endpoint or catch a missed job running behind your firewall.
        </p>
      </div>
      <ul className="divide-y">
        {FEATURES.map(({ Icon, title, type, body }) => (
          <li key={type} className="flex gap-4 py-6 first:pt-0 last:pb-0">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-primary">
              <Icon className="size-5" aria-hidden />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg font-bold tracking-tight">{title}</h3>
                <span className="rounded bg-muted px-2 py-1 font-mono text-[11px] text-muted-foreground">
                  {type}
                </span>
              </div>
              <p className="mt-1.5 leading-relaxed text-muted-foreground">{body}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
