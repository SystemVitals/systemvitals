import { OG_CONTENT_TYPE, OG_SIZE, renderOgCard } from "@/lib/og";
import { SITE } from "@/lib/site";

export const alt = `${SITE.name} — ${SITE.tagline}`;
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

export default async function Image() {
  return renderOgCard({
    title: "Catch outages.",
    titleAccent: "Investigate with AI.",
    subtitle:
      SITE.description,
    pill: { label: "All systems operational", tone: "up" },
  });
}
