import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const notFound = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});
vi.mock("next/navigation", () => ({ notFound: () => notFound() }));

async function renderPage() {
  const { default: ConnectorsPage } = await import("./page");
  render(<ConnectorsPage />);
}

describe("/connectors", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    notFound.mockClear();
  });

  it("documents setup, tools, examples and access for the hosted connector", async () => {
    vi.stubEnv("NEXT_PUBLIC_MCP_URL", "https://mcp.example.test/mcp");
    await renderPage();

    expect(
      screen.getByRole("heading", { level: 1, name: "Connect Claude and ChatGPT" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Updated December 18, 2026")).toBeInTheDocument();
    expect(screen.getAllByText("https://mcp.example.test/mcp").length).toBeGreaterThan(0);
    expect(screen.getByText(/Settings → Connectors/)).toBeInTheDocument();
    expect(screen.getByText(/Plugins → Add → Add custom MCP server/)).toBeInTheDocument();
    for (const tool of ["list_down_checks", "get_check_evidence", "get_health_overview"]) {
      expect(screen.getByText(tool)).toBeInTheDocument();
    }
    expect(screen.getAllByRole("listitem").length).toBeGreaterThanOrEqual(10);
    expect(document.body.textContent).toMatch(/health:read/);
    expect(document.body.textContent).toMatch(/cannot create, change or delete anything/);
    expect(document.body.textContent).toMatch(/Account → Connected apps/);
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute(
      "href",
      "/privacy",
    );
    expect(screen.getByText("Questions about the connector?")).toBeInTheDocument();
    expect(
      screen.getAllByRole("link", { name: "support@systemvitals.link" }).length,
    ).toBeGreaterThan(0);
  });

  it("is not found when the deployment has no hosted connector", async () => {
    vi.stubEnv("NEXT_PUBLIC_MCP_URL", "");
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });
});
