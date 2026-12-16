import { beforeEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MockedProvider } from "@apollo/client/testing/react";
import { GraphQLError, print } from "graphql";
import { CheckDetail, type CheckDetailData } from "@/components/app/check-detail";
import {
  CHANNELS,
  CHECK,
  CHECK_BY_ORGANIZATION_SLUG,
  DELETE_CHECK,
  PAUSE_CHECK,
  SET_CHECK_CHANNEL_ENABLED,
  UPDATE_CHECK,
} from "@/lib/queries";
import { CHECK_BY_SLUG } from "@/lib/legacy-queries";
import type { Org } from "@/lib/org-context";

const orgContext = vi.hoisted(() => ({
  orgs: [] as Org[],
}));

vi.mock("@/lib/org-context", () => ({
  useOrg: () => ({ activeOrg: orgContext.orgs[0] ?? null, orgs: orgContext.orgs }),
}));

const ORGS = [
  {
    id: "org-source",
    name: "Source Org",
    slug: "source",
    role: "OWNER",
    plan: "SOLO",
    creatorUserId: "creator-source",
    creatorLabel: "source@example.com",
    pingKey: "source",
  },
  {
    id: "org-destination",
    name: "Destination Org",
    slug: "destination",
    role: "OWNER",
    plan: "SOLO",
    creatorUserId: "creator-destination",
    creatorLabel: "destination@example.com",
    pingKey: "destination",
  },
] satisfies Org[];

const CHECK_DATA: CheckDetailData = {
  id: "c1",
  organizationId: "org-source",
  notificationChannelIds: ["email"],
  name: "Nightly backup",
  slug: "nightly-backup",
  type: "HEARTBEAT",
  target: null,
  method: null,
  expectedStatus: null,
  intervalSeconds: null,
  timeoutMs: null,
  periodSeconds: 300,
  graceSeconds: 60,
  schedule: null,
  tz: null,
  nextExpectedAt: null,
  description: null,
  agentInstructions: null,
  status: "UP",
  pingSlug: "abc123",
  events: [
    {
      id: "e1",
      status: "UP",
      timestamp: "2026-07-22T11:41:58.645Z",
      error: null,
      responseTimeMs: null,
      statusCode: null,
      sourceIp: "203.0.113.40",
    },
    {
      id: "e2",
      status: "DOWN",
      timestamp: "2026-07-22T11:00:00.000Z",
      error: "missed heartbeat",
      responseTimeMs: null,
      statusCode: null,
      sourceIp: null,
    },
  ],
};

const ENABLED_CHANNELS = [
  {
    __typename: "NotificationChannelModel",
    id: "email",
    organizationId: "org-source",
    type: "EMAIL",
    configJson: '{"email":"alerts@example.com"}',
    enabled: true,
    verificationStatus: "VERIFIED",
    verificationDeliveryStatus: "DELIVERED",
    verificationExpiresAt: null,
  },
  {
    __typename: "NotificationChannelModel",
    id: "webhook",
    organizationId: "org-source",
    type: "WEBHOOK",
    configJson: '{"url":"https://hooks.example.com/private-token"}',
    enabled: true,
    verificationStatus: "NOT_REQUIRED",
    verificationDeliveryStatus: "NOT_REQUIRED",
    verificationExpiresAt: null,
  },
  {
    __typename: "NotificationChannelModel",
    id: "telegram-disabled",
    organizationId: "org-source",
    type: "TELEGRAM",
    configJson: '{"chatTitle":"Disabled room"}',
    enabled: false,
    verificationStatus: "NOT_REQUIRED",
    verificationDeliveryStatus: "NOT_REQUIRED",
    verificationExpiresAt: null,
  },
];

const channelsMock = {
  request: {
    query: CHANNELS,
    variables: { organizationId: "org-source" },
  },
  result: { data: { channels: ENABLED_CHANNELS } },
};

function renderDetail(
  props: Partial<Parameters<typeof CheckDetail>[0]> = {},
  mocks: React.ComponentProps<typeof MockedProvider>["mocks"] = [channelsMock],
) {
  return render(
    <MockedProvider mocks={mocks}>
      <CheckDetail
        check={CHECK_DATA}
        loading={false}
        error={undefined}
        onRefetch={() => {}}
        onMoved={() => {}}
        {...props}
      />
    </MockedProvider>
  );
}

describe("CheckDetail", () => {
  beforeEach(() => {
    orgContext.orgs = ORGS;
  });

  it("copies an outage prompt using only the check ID and no credentials or user text", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    try {
      renderDetail({ check: { ...CHECK_DATA, status: "DOWN", description: "private note" } });
      fireEvent.click(screen.getByRole("button", { name: "Copy agent prompt" }));
      expect(await screen.findByText("Agent prompt copied")).toBeInTheDocument();
      const prompt = writeText.mock.calls[0][0];
      expect(prompt).toContain('get_check_evidence with id "c1"');
      expect(screen.getByRole("link", { name: "Investigate with AI" })).toHaveAttribute("href", "/agents?check=c1");
      expect(prompt).not.toMatch(/private note|abc123|Nightly backup/);
      expect(screen.getByRole("link", { name: "View events" })).toHaveAttribute("href", "#events");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("loads canonical organization identity on the direct route and preserves the legacy tuple", () => {
    expect(print(CHECK)).toContain("organizationId");
    expect(print(CHECK)).not.toContain("projectId");
    expect(print(CHECK)).toContain("notificationChannelIds");
    expect(print(CHECK_BY_SLUG)).toContain("organizationId");
    expect(print(CHECK_BY_SLUG)).toContain("projectId");
    expect(print(CHECK_BY_SLUG)).toContain("notificationChannelIds");
  });

  it("renders the check's name, status badge and events", () => {
    renderDetail();

    expect(screen.getByText("Nightly backup")).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Up" })).toBeInTheDocument();
    expect(screen.getByText("203.0.113.40")).toBeInTheDocument();
    expect(screen.getByText("missed heartbeat")).toBeInTheDocument();
  });

  it("requests the description and agent instructions on every check query", () => {
    for (const document of [CHECK, CHECK_BY_ORGANIZATION_SLUG, CHECK_BY_SLUG, UPDATE_CHECK]) {
      expect(print(document)).toContain("description");
      expect(print(document)).toContain("agentInstructions");
    }
  });

  it("shows agent instructions in their own section", () => {
    renderDetail({
      check: {
        ...CHECK_DATA,
        description: "Restart the job",
        agentInstructions: "Audit: read the job logs\nFix: restart only if idle",
      },
    });

    const card = screen.getByRole("region", { name: "Agent instructions" });
    const text = within(card).getByText(/Audit: read the job logs/);
    expect(text.textContent).toBe("Audit: read the job logs\nFix: restart only if idle");
    expect(text).toHaveClass("whitespace-pre-wrap");
    expect(
      within(screen.getByRole("region", { name: "How to fix" })).queryByText(/Audit:/)
    ).not.toBeInTheDocument();
  });

  it("omits the agent instructions section when there are none", () => {
    renderDetail();
    expect(screen.queryByRole("region", { name: "Agent instructions" })).not.toBeInTheDocument();
  });

  it("shows the description as fix instructions, keeping its line breaks", () => {
    renderDetail({
      check: { ...CHECK_DATA, description: "1. SSH into the host\n2. Restart the job" },
    });

    const card = screen.getByRole("region", { name: "How to fix" });
    const text = within(card).getByText(/SSH into the host/);
    expect(text.textContent).toBe("1. SSH into the host\n2. Restart the job");
    expect(text).toHaveClass("whitespace-pre-wrap");
  });

  it("omits the fix instructions when the check has no description", () => {
    renderDetail();
    expect(screen.queryByRole("region", { name: "How to fix" })).not.toBeInTheDocument();
  });

  it("shows the skeleton while loading with no data yet", () => {
    const { container } = renderDetail({ check: undefined, loading: true });

    expect(container.querySelectorAll(".animate-pulse").length).toBeGreaterThan(0);
    expect(screen.queryByText("Nightly backup")).not.toBeInTheDocument();
  });

  it("surfaces a query error through the error dialog", async () => {
    renderDetail({ error: new Error("Not Found") });

    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: "Error" })).toBeInTheDocument();
    });
    expect(screen.getByText("Not Found")).toBeInTheDocument();
  });

  it("loads channels once for the check organization and renders enabled detail controls", async () => {
    const channelsResult = vi.fn(() => ({
      data: { channels: ENABLED_CHANNELS },
    }));

    const { container } = renderDetail({}, [
      {
        request: {
          query: CHANNELS,
          variables: { organizationId: "org-source" },
        },
        result: channelsResult,
      },
    ]);

    expect(
      await screen.findByRole("switch", {
        name: /Nightly backup.*Email notifications/i,
      }),
    ).toBeChecked();
    expect(
      screen.getByRole("switch", {
        name: /Nightly backup.*Webhook notifications/i,
      }),
    ).not.toBeChecked();
    expect(
      screen.queryByRole("switch", {
        name: /Telegram notifications/i,
      }),
    ).not.toBeInTheDocument();
    expect(container.querySelector('[data-variant="detail"]')).toBeInTheDocument();
    expect(channelsResult).toHaveBeenCalledTimes(1);
  });

  it("shows a neutral loading state without false notification messaging", async () => {
    renderDetail({}, [
      {
        request: {
          query: CHANNELS,
          variables: { organizationId: "org-source" },
        },
        delay: 150,
        result: { data: { channels: ENABLED_CHANNELS } },
      },
    ]);

    expect(
      screen.getByRole("status", { name: "Loading notification channels" }),
    ).toHaveTextContent("Loading notification channels…");
    expect(
      screen.queryByText("No active notification channels"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Notifications off/)).not.toBeInTheDocument();

    expect(
      await screen.findByRole("switch", {
        name: /Nightly backup.*Email notifications/i,
      }),
    ).toBeChecked();
  });

  it("surfaces channel loading failures and retries for the same organization", async () => {
    const successfulRetry = vi.fn(() => ({
      data: { channels: ENABLED_CHANNELS },
    }));
    renderDetail({}, [
      {
        request: {
          query: CHANNELS,
          variables: { organizationId: "org-source" },
        },
        error: new Error("network unavailable"),
      },
      {
        request: {
          query: CHANNELS,
          variables: { organizationId: "org-source" },
        },
        result: successfulRetry,
      },
    ]);

    const dialog = await screen.findByRole("dialog", {
      name: "Notification channels unavailable",
    });
    expect(dialog).toHaveTextContent(
      "Could not load notification channels. Please try again.",
    );
    expect(
      screen.getByRole("status", {
        name: "Notification channels unavailable",
        hidden: true,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No active notification channels"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Notifications off/)).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Retry notification channels" }),
    );

    expect(
      await screen.findByRole("switch", {
        name: /Nightly backup.*Email notifications/i,
      }),
    ).toBeChecked();
    expect(successfulRetry).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", {
          name: "Notification channels unavailable",
        }),
      ).not.toBeInTheDocument(),
    );
  });

  it("keeps cached controls and shows only the save error when its recovery refetch fails", async () => {
    const failedRefetch = vi.fn(() => ({
      errors: [new GraphQLError("refetch unavailable")],
    }));
    renderDetail({}, [
      {
        request: {
          query: CHANNELS,
          variables: { organizationId: "org-source" },
        },
        result: { data: { channels: ENABLED_CHANNELS } },
      },
      {
        request: {
          query: SET_CHECK_CHANNEL_ENABLED,
          variables: {
            checkId: "c1",
            channelId: "email",
            enabled: false,
          },
        },
        error: new Error("save unavailable"),
      },
      {
        request: {
          query: CHANNELS,
          variables: { organizationId: "org-source" },
        },
        result: failedRefetch,
      },
    ]);

    const emailSwitch = await screen.findByRole("switch", {
      name: /Nightly backup.*Email notifications/i,
    });
    expect(emailSwitch).toBeChecked();

    fireEvent.click(emailSwitch);

    const saveDialog = await screen.findByRole("dialog", { name: "Error" });
    expect(saveDialog).toHaveTextContent(
      "Could not update notifications for Nightly backup. Please try again.",
    );
    await waitFor(() => expect(emailSwitch).toBeChecked());
    await waitFor(() => expect(failedRefetch).toHaveBeenCalledTimes(1));
    expect(
      screen.getByRole("switch", {
        name: /Nightly backup.*Webhook notifications/i,
        hidden: true,
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", {
        name: "Notification channels unavailable",
        hidden: true,
      }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("dialog", { hidden: true })).toHaveLength(1);
  });

  it("shows DOWN and recovery history with routing but no acknowledge action", async () => {
    renderDetail({
      check: {
        ...CHECK_DATA,
        status: "DOWN",
        events: [
          {
            id: "recovery",
            status: "UP",
            timestamp: "2026-07-22T12:00:00.000Z",
            error: null,
            responseTimeMs: null,
            statusCode: null,
            sourceIp: "198.51.100.12",
          },
          {
            id: "outage",
            status: "DOWN",
            timestamp: "2026-07-22T11:00:00.000Z",
            error: "missed heartbeat",
            responseTimeMs: null,
            statusCode: null,
            sourceIp: null,
          },
        ],
      },
    });

    expect(screen.getByRole("status", { name: "Down" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /acknowledge/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Acknowledged")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to dashboard" })).toHaveAttribute(
      "href",
      "/dashboard",
    );
    expect(screen.getByText("Up")).toBeInTheDocument();
    // The status badge and the outage event.
    expect(screen.getAllByText("Down")).toHaveLength(2);
    // The newest event is a recovery, so no "Down for" streak is claimed.
    expect(screen.queryByText("Down for")).not.toBeInTheDocument();
    expect(
      await screen.findByRole("switch", {
        name: /Nightly backup.*Email notifications/i,
      }),
    ).toBeInTheDocument();
  });

  it("pauses the check from its page and refreshes it", async () => {
    const onRefetch = vi.fn();
    const pauseResult = vi.fn(() => ({
      data: { pauseCheck: { __typename: "CheckModel", id: CHECK_DATA.id, status: "PAUSED" } },
    }));
    renderDetail({ onRefetch }, [
      channelsMock,
      { request: { query: PAUSE_CHECK, variables: { id: CHECK_DATA.id } }, result: pauseResult },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Pause" }));

    await waitFor(() => expect(pauseResult).toHaveBeenCalledOnce());
    await waitFor(() => expect(onRefetch).toHaveBeenCalled());
  });

  it("deletes a check only after confirmation", async () => {
    const onDeleted = vi.fn();
    const deleteResult = vi.fn(() => ({ data: { deleteCheck: true } }));
    renderDetail({ onDeleted }, [
      channelsMock,
      { request: { query: DELETE_CHECK, variables: { id: CHECK_DATA.id } }, result: deleteResult },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", {
      name: `Delete ${CHECK_DATA.name}?`,
    });
    expect(within(dialog).getByText(/cannot be undone/i)).toBeInTheDocument();
    expect(deleteResult).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete check" }));

    await waitFor(() => expect(deleteResult).toHaveBeenCalledOnce());
    await waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
  });

  it("hides deletion on routes that cannot navigate away afterwards", () => {
    renderDetail();
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
  });
});
