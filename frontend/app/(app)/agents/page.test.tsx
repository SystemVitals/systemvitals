import { fireEvent, render, screen } from "@testing-library/react";
import { MockedProvider } from "@apollo/client/testing/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DownChecksProvider } from "@/lib/down-checks";
import { ACCOUNT_DOWN_CHECKS } from "@/lib/queries";
import AgentsPage from "./page";

let search = "";
vi.mock("next/navigation", () => ({
  usePathname: () => "/agents",
  useSearchParams: () => new URLSearchParams(search),
  useRouter: () => ({ push: vi.fn() }),
}));
const check = {
  id: "c123",
  name: "Sensitive workload",
  slug: "hidden-slug",
  type: "HTTP",
  statusCode: 503,
  since: "2026-02-01T10:30:00Z",
  organization: { id: "private-org", name: "Private tenant", slug: "tenant" },
};

function setup(query = "", checks = [check]) {
  search = query;
  render(
    <MockedProvider
      mocks={[
        {
          request: { query: ACCOUNT_DOWN_CHECKS },
          result: { data: { accountDownChecks: checks } },
        },
      ]}
    >
      <DownChecksProvider>
        <AgentsPage />
      </DownChecksProvider>
    </MockedProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("AI agents", () => {
  it("limits the live prompt to the selected check and leaves identifiers out of chat snapshots", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    setup("check=c123");
    const preview = () => (screen.getByLabelText("Prompt preview") as HTMLTextAreaElement).value;
    await screen.findByText(/HTTP 503/);
    expect(preview()).toContain('get_check_evidence with id "c123"');
    expect(screen.getByRole("link", { name: "View check" })).toHaveAttribute(
      "href",
      "/tenant/hidden-slug",
    );
    fireEvent.click(screen.getByRole("button", { name: "Without MCP" }));
    fireEvent.click(screen.getByRole("button", { name: "Draft update" }));
    expect(preview()).toContain("HTTP 503");
    expect(preview()).toContain("2026-02-01T10:30:00.000Z");
    expect(preview()).toContain("Do not send");
    expect(preview()).not.toMatch(/Sensitive|tenant|c123|private|hidden-slug/i);
    fireEvent.click(screen.getByRole("button", { name: "Copy prompt" }));
    await screen.findByText("Copied");
    expect(writeText).toHaveBeenCalledWith(preview());
  });
  it("does not turn a stale or forged check ID into a prompt", async () => {
    setup("check=unknown");
    await screen.findByText(/no longer in the outage list/);
    expect(screen.queryByLabelText("Prompt preview")).toBeNull();
  });
  it("offers a live status query and client setup even when nothing is down", async () => {
    setup("", []);
    await screen.findByText("No checks down");
    expect((screen.getByLabelText("Prompt preview") as HTMLTextAreaElement).value).toContain(
      "list_down_checks",
    );
    fireEvent.click(screen.getByRole("button", { name: "Connect Gemini CLI" }));
    expect(await screen.findByLabelText("Token name")).toHaveValue("Gemini CLI");
  });

  it("shows the hosted connector card when NEXT_PUBLIC_MCP_URL is set", () => {
    vi.stubEnv("NEXT_PUBLIC_MCP_URL", "https://mcp.example.test/mcp");
    setup();
    expect(screen.getByText("Claude and ChatGPT")).toBeInTheDocument();
    expect(screen.getByText("https://mcp.example.test/mcp")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy MCP URL" })).toBeInTheDocument();
    expect(screen.getByText(/Settings → Connectors → Add custom connector/)).toBeInTheDocument();
    expect(
      screen.getByText(/Plugins → Add → Add custom MCP server, paste the URL and keep OAuth/),
    ).toBeInTheDocument();
    expect(screen.getByText(/depends on your ChatGPT plan and workspace settings/)).toBeInTheDocument();
  });

  it("hides the connector card when NEXT_PUBLIC_MCP_URL is unset", () => {
    vi.stubEnv("NEXT_PUBLIC_MCP_URL", "");
    setup();
    expect(screen.queryByText("Claude and ChatGPT")).not.toBeInTheDocument();
  });
});
