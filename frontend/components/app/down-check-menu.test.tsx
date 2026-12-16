import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MockedProvider } from "@apollo/client/testing/react";
import { describe, it, expect, vi } from "vitest";
import { ACCOUNT_DOWN_CHECKS } from "@/lib/queries";
import { DownChecksProvider } from "@/lib/down-checks";
import { DownCheckMenu } from "./down-check-menu";
import { OrgSwitcher } from "./org-switcher";

const orgs = [
  { id: "one", name: "Studio", slug: "studio" },
  { id: "two", name: "Operations", slug: "ops" },
];
vi.mock("@/lib/org-context", () => ({
  useOrg: () => ({ orgs, activeOrg: orgs[0], activeOrgId: "one", setActiveOrgId: vi.fn() }),
}));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ refetchMe: vi.fn() }) }));

const down = [
  {
    id: "a",
    name: "Search",
    slug: "search",
    type: "HTTP",
    statusCode: 503,
    since: null,
    organization: orgs[0],
  },
  {
    id: "b",
    name: "Worker",
    slug: "worker",
    type: "HEARTBEAT",
    statusCode: null,
    since: "2026-11-05T12:00:00Z",
    organization: orgs[1],
  },
  {
    id: "c",
    name: "Queue",
    slug: "queue",
    type: "TCP",
    statusCode: null,
    since: null,
    organization: orgs[1],
  },
];
function setup(error = false) {
  const request = { query: ACCOUNT_DOWN_CHECKS };
  const result = vi.fn(() => ({ data: { accountDownChecks: [] } }));
  render(
    <MockedProvider
      mocks={[
        error
          ? { request, error: new Error("offline") }
          : { request, result: { data: { accountDownChecks: down } } },
        { request, result },
      ]}
    >
      <DownChecksProvider>
        <OrgSwitcher />
        <DownCheckMenu />
      </DownChecksProvider>
    </MockedProvider>,
  );
  return result;
}

const icon = () => document.head.querySelector<HTMLLinkElement>('link[rel=icon][href^="data:image/"]');

describe("Live failure navigation", () => {
  it("caps large counts at 99+ and restores the original icon on sign-out", async () => {
    const original = document.createElement("link");
    original.rel = "icon";
    original.href = "/icon.svg";
    document.head.appendChild(original);
    try {
      const checks = Array.from({ length: 101 }, (_, index) => ({ ...down[0], id: String(index) }));
      const view = render(
        <MockedProvider
          mocks={[
            { request: { query: ACCOUNT_DOWN_CHECKS }, result: { data: { accountDownChecks: checks } } },
          ]}
        >
          <DownChecksProvider>
            <DownCheckMenu />
          </DownChecksProvider>
        </MockedProvider>,
      );
      await screen.findByRole("button", { name: "101 checks down" });
      await waitFor(() => expect(decodeURIComponent(icon()?.href ?? "")).toContain(">99+</text>"));
      view.unmount();
      expect(icon()).toBeNull();
      expect(original).toBeInTheDocument();
    } finally {
      original.remove();
    }
  });

  it("shows the active workspace badge and counts beside each affected option", async () => {
    setup();
    const trigger = screen.getByLabelText("Organization");
    expect(await within(trigger).findByText("1 down")).toBeInTheDocument();
    fireEvent.click(trigger);
    const list = await screen.findByRole("listbox");
    expect(within(list).getByRole("option", { name: /Operations.*2 down/ })).toBeInTheDocument();
    expect(within(list).getByRole("option", { name: /Studio.*1 down/ })).toBeInTheDocument();
  });

  it("links across organizations and clears recovered checks on return", async () => {
    const refetch = setup();
    fireEvent.click(await screen.findByRole("button", { name: "3 checks down" }));
    expect(await screen.findByRole("link", { name: /Worker.*Operations/ })).toHaveAttribute(
      "href",
      "/ops/worker",
    );
    expect(screen.getByText("HTTP 503")).toBeInTheDocument();
    expect(screen.getByText("Missed heartbeat")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Investigate with AI" })).toHaveAttribute("href", "/agents");
    expect(decodeURIComponent(icon()?.href ?? "")).toContain(">3</text>");
    fireEvent(document, new Event("visibilitychange"));
    await waitFor(() => expect(refetch).toHaveBeenCalledOnce());
    expect(await screen.findByRole("button", { name: "No checks down" })).toBeInTheDocument();
    expect(screen.queryByText("1 down")).toBeNull();
    expect(screen.queryByText("Worker")).toBeNull();
    await waitFor(() => expect(icon()).toBeNull());
  });

  it("does not misreport a failed request as healthy and allows retry", async () => {
    setup(true);
    fireEvent.click(await screen.findByRole("button", { name: "Status unavailable" }));
    expect(screen.queryByText("No checks down")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("button", { name: "No checks down" })).toBeInTheDocument();
  });
});
