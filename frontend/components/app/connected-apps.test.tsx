import { MockedProvider } from "@apollo/client/testing/react";
import type { MockedResponse } from "@apollo/client/testing";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { GraphQLError } from "graphql";
import { describe, expect, it } from "vitest";

import { CONNECTED_APPS, REVOKE_CONNECTED_APP } from "@/lib/queries";
import { ConnectedAppsSection } from "./connected-apps";

const app = {
  __typename: "ConnectedAppModel",
  id: "app-1",
  clientName: "Claude",
  clientHost: "claude.ai",
  scope: "health:read",
  createdAt: "2026-12-01T12:00:00.000Z",
  lastUsedAt: null as string | null,
};
const used = {
  ...app,
  id: "app-2",
  clientName: "ChatGPT",
  clientHost: "chatgpt.com",
  lastUsedAt: "2026-12-10T12:00:00.000Z",
};

const listMock = (apps: unknown[]): MockedResponse => ({
  request: { query: CONNECTED_APPS },
  result: { data: { connectedApps: apps } },
});

function setup(mocks: MockedResponse[]) {
  render(
    <MockedProvider mocks={mocks}>
      <ConnectedAppsSection />
    </MockedProvider>,
  );
}

describe("ConnectedAppsSection", () => {
  it("lists name, host, approved date and last used", async () => {
    setup([listMock([app, used])]);
    expect(await screen.findByText("Claude (claude.ai)")).toBeInTheDocument();
    expect(screen.getByText("ChatGPT (chatgpt.com)")).toBeInTheDocument();
    expect(screen.getAllByText(/Approved/)).toHaveLength(2);
    expect(screen.getByText(/Never/)).toBeInTheDocument();
    expect(screen.getAllByText(/Last used/)).toHaveLength(2);
  });

  it("shows an empty state", async () => {
    setup([listMock([])]);
    expect(await screen.findByText("No apps connected")).toBeInTheDocument();
  });

  it.each<[string, MockedResponse]>([
    ["a network error", { request: { query: CONNECTED_APPS }, error: new Error("secret detail") }],
    [
      "a GraphQL error",
      {
        request: { query: CONNECTED_APPS },
        result: { errors: [new GraphQLError("secret detail")] },
      },
    ],
  ])("shows a load error instead of the empty state on %s", async (_name, mock) => {
    setup([mock]);
    expect(await screen.findByText("Couldn't load connected apps. Try again.")).toBeInTheDocument();
    expect(screen.queryByText("No apps connected")).not.toBeInTheDocument();
    expect(screen.queryByText(/secret detail/)).not.toBeInTheDocument();
  });

  it("confirms in a dialog, revokes and refetches", async () => {
    let refetched = false;
    setup([
      listMock([app]),
      {
        request: { query: REVOKE_CONNECTED_APP, variables: { id: "app-1" } },
        result: { data: { revokeConnectedApp: true } },
      },
      {
        request: { query: CONNECTED_APPS },
        result: () => {
          refetched = true;
          return { data: { connectedApps: [] } };
        },
      },
    ]);
    await screen.findByText("Claude (claude.ai)");
    fireEvent.click(screen.getByRole("button", { name: /Revoke/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke access" }));
    expect(await screen.findByText("No apps connected")).toBeInTheDocument();
    expect(refetched).toBe(true);
  });

  it("shows a generic error dialog when revoking fails", async () => {
    setup([
      listMock([app]),
      {
        request: { query: REVOKE_CONNECTED_APP, variables: { id: "app-1" } },
        error: new Error("secret server detail"),
      },
    ]);
    await screen.findByText("Claude (claude.ai)");
    fireEvent.click(screen.getByRole("button", { name: /Revoke/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke access" }));
    await waitFor(() =>
      expect(screen.getByText("We couldn't revoke this app's access. Please try again.")).toBeInTheDocument(),
    );
    expect(screen.queryByText(/secret server detail/)).not.toBeInTheDocument();
  });
});
