import { Card, CardContent } from "@/components/ui/card";
import { StatusBadge } from "@/components/status-badge";

// 30-day uptime strip — true = healthy, false = incident
function buildStrip(total: number, outages: number[]): boolean[] {
  const strip = Array.from({ length: total }, () => true);
  for (const i of outages) {
    if (i >= 0 && i < total) strip[i] = false;
  }
  return strip;
}

// Uptime percentages reflect a 90-day monitoring window; the visual strip shows
// the most recent 30 days. 1 incident segment in the 30-day strip is consistent
// with ~99% uptime over the broader 90-day history.
const SERVICES = [
  {
    name: "API",
    strip: buildStrip(30, [22]),
    uptime: "99.7%",
  },
  {
    name: "Database",
    strip: buildStrip(30, []),
    uptime: "100%",
  },
  {
    name: "CDN",
    strip: buildStrip(30, [7]),
    uptime: "99.4%",
  },
  {
    name: "Webhooks",
    strip: buildStrip(30, [14]),
    uptime: "99.5%",
  },
] as const;

export function StatusShowcase() {
  return (
    <section
      id="status-pages"
      className="mx-auto grid max-w-[1240px] items-center gap-10 border-t px-5 py-16 sm:px-8 lg:grid-cols-[1.15fr_1fr] lg:gap-20 lg:py-24"
    >
      <div className="lg:order-last">
        <p className="mb-4 font-mono text-xs font-semibold tracking-widest text-primary uppercase">
          Public status pages
        </p>
        <h2 className="text-4xl leading-tight font-extrabold tracking-[-.045em]">
          Give customers a place to check status
        </h2>
        <p className="mt-4 leading-relaxed text-muted-foreground">
          Choose which services to share. Publish their uptime history and incidents on a page with your
          own title and branding.
        </p>
      </div>
      <Card className="gap-0 overflow-hidden py-0 shadow-md">
        {/* Browser chrome bar */}
        <div className="flex items-center gap-2 border-b border-border bg-muted/50 px-4 py-3">
          <span className="h-2.5 w-2.5 rounded-full bg-destructive/60" />
          <span className="h-2.5 w-2.5 rounded-full bg-warning/60" />
          <span className="h-2.5 w-2.5 rounded-full bg-success/60" />
          <div className="mx-auto rounded bg-background px-4 py-0.5 text-xs text-muted-foreground">
            Service status · Preview
          </div>
        </div>

        <CardContent className="p-6">
          {/* Status page header */}
          <div className="mb-6 flex items-center justify-between">
            <div>
              <p className="font-heading text-lg font-bold">Storefront</p>
              <p className="text-sm text-muted-foreground">All systems operational</p>
            </div>
            <StatusBadge status="UP" />
          </div>

          {/* Service rows */}
          <div className="flex flex-col gap-4">
            {SERVICES.map((svc) => (
              <div key={svc.name}>
                <div className="mb-1 flex items-center justify-between text-sm">
                  <span className="font-medium">{svc.name}</span>
                  <span className="text-muted-foreground">{svc.uptime}</span>
                </div>
                {/* 30-day uptime strip */}
                <div className="flex gap-0.5">
                  {svc.strip.map((healthy, i) => (
                    <div
                      key={i}
                      className={`h-5 flex-1 rounded-[2px] ${healthy ? "bg-success" : "bg-destructive"}`}
                      title={healthy ? "Operational" : "Incident"}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Resolved incident */}
          <div className="mt-6 rounded-lg border border-border/60 bg-muted/30 px-4 py-3">
            <p className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">Jun 14</span> — API latency spike ·{" "}
              <span className="text-success font-medium">Resolved in 23 min</span>
            </p>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
