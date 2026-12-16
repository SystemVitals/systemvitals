import { describe, expect, it } from "vitest";
import { LayoutGrid, Sparkles } from "lucide-react";
import { APP_NAV_SECTIONS } from "@/components/app/sidebar";

describe("app navigation", () => {
  it("groups Overview and AI investigations across all organizations", () => {
    expect(APP_NAV_SECTIONS[0]).toEqual({
      label: "All organizations",
      items: [
        { label: "Overview", href: "/overview", icon: LayoutGrid },
        { label: "AI agents", href: "/agents", icon: Sparkles },
      ],
    });
  });
});
