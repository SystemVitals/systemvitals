import { MockedProvider } from "@apollo/client/testing/react";
import type { MockedResponse } from "@apollo/client/testing";
import { InMemoryCache } from "@apollo/client";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Link from "next/link";
import { StrictMode } from "react";

import { API_TOKENS, CREATE_API_TOKEN, CREATE_PERSONAL_ACCESS_TOKEN } from "@/lib/queries";
import { ConnectAgentDialog } from "./connect-agent-dialog";
import { PersonalAccessTokensSection } from "./personal-access-tokens";

const plaintext = "svt_once_only_secret";
const tokenName = "Claude Code — Production";
const organization = { organizationId: "org_123", organizationName: "Production" };
const mockRouterPush = vi.fn();

describe('account personal access wizard', () => {
  beforeEach(() => {
    history.replaceState(null, '', '/account#personal-access-tokens');
    Object.defineProperty(navigator, 'clipboard', { configurable: true,
      value: {writeText: vi.fn().mockResolvedValue(undefined)} });
  });
  it('creates an account credential without organization or capability inputs', async () => {
    const cache = new InMemoryCache();
    render(<MockedProvider cache={cache} mocks={[{
      request: {query: CREATE_PERSONAL_ACCESS_TOKEN, variables: {name:'Claude Code',expirationDays:30}},
      result: {data:{createPersonalAccessToken:{id:'account-token',name:'Claude Code',
        scopes:['account:manage'],organizationId:null,expiresAt:'2026-11-13T12:00:00Z',plaintext}}},
    }]}><ConnectAgentDialog scope="account" /></MockedProvider>);
    fireEvent.click(screen.getByRole('button',{name:'Create personal access token'}));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('combobox',{name:/agent client/i})).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/token name/i),{target:{value:'Claude Code'}});
    expect(within(dialog).getByText(/all organizations you can access/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/password changes and token administration/i)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button',{name:'Create token'}));
    await screen.findByText(plaintext);
    expect(JSON.stringify(cache.extract())).not.toContain(plaintext);
    fireEvent.click(screen.getByRole('button',{name:/copy token/i}));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(plaintext));
  });
  it('previews the expiration date and confirms the created token', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-26T12:00:00Z'));
    try {
      render(<MockedProvider mocks={[{
        request: {query: CREATE_PERSONAL_ACCESS_TOKEN, variables: {name:'Claude Code', expirationDays:30}},
        result: {data:{createPersonalAccessToken:{id:'account-token',name:'Claude Code',
          scopes:['account:manage'],organizationId:null,expiresAt:'2026-11-25T12:00:00Z',plaintext}}},
      }]}><ConnectAgentDialog scope="account" /></MockedProvider>);
      fireEvent.click(screen.getByRole('button',{name:'Create personal access token'}));
      const dialog = await screen.findByRole('dialog');
      fireEvent.change(within(dialog).getByLabelText(/token name/i),{target:{value:'Claude Code'}});
      const expiresOn = new Intl.DateTimeFormat(undefined, {dateStyle:'medium'})
        .format(new Date('2026-11-25T12:00:00Z'));
      expect(within(dialog).getByText(`Expires on ${expiresOn}.`)).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button',{name:'Create token'}));
      expect(await screen.findByRole('heading',{name:'Token created'})).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toHaveTextContent(`Claude Code is active until ${expiresOn}`);
      // The MCP server is named after the product, not a placeholder label.
      expect(screen.getByText(/claude mcp add 'systemvitals' /)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
  it('offers account creation from account connection history', async () => {
    render(<MockedProvider mocks={[{request:{query:API_TOKENS},result:{data:{apiTokens:[]}}}]}>
      <PersonalAccessTokensSection />
    </MockedProvider>);
    expect(screen.getByRole('button',{name:'Create personal access token'})).toBeInTheDocument();
  });
  it('refreshes same-page history after an uncertain account creation', async () => {
    const recovered = {id:'lost-token',name:'Lost response agent',prefix:'svt_lost',scopes:['account:manage'],
      organizationId:null,projectName:null,organizationName:null,createdAt:'2026-10-14T12:00:00Z',
      expiresAt:null,lastUsedAt:null,revokedAt:null};
    render(<MockedProvider mocks={[
      {request:{query:API_TOKENS},result:{data:{apiTokens:[]}}},
      {request:{query:API_TOKENS},result:{data:{apiTokens:[recovered]}}},
      {request:{query:CREATE_PERSONAL_ACCESS_TOKEN,variables:{name:'Claude Code',expirationDays:30}},
        error:new Error('Response lost')},
    ]}><PersonalAccessTokensSection /></MockedProvider>);
    await screen.findByText('No access tokens yet');
    fireEvent.click(screen.getByRole('button',{name:'Create personal access token'}));
    fireEvent.change(await screen.findByLabelText(/token name/i),{target:{value:'Claude Code'}});
    fireEvent.click(screen.getByRole('button',{name:'Create token'}));
    await screen.findByRole('alert',{name:'Token status unknown'});
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button',{name:'Review tokens'}));
    await screen.findByRole('listitem',{name:'Lost response agent'});
  });
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockRouterPush }),
}));

vi.mock("@/lib/org-context", () => ({
  useOrg: () => ({
    activeOrg: {
      id: "org_123",
      name: "Production",
      slug: "production",
      role: "OWNER",
      plan: "SIGNAL",
      creatorUserId: "user-1",
      creatorLabel: "owner@example.com",
      pingKey: "ping-key",
    },
  }),
}));

function successResult(name: string) {
  return {
    data: {
      createScopedApiToken: {
        id: "token_123",
        name,
        scopes: ["checks:read", "checks:write"],
        organizationId: "org_123",
        expiresAt: null,
        plaintext,
      },
    },
  };
}

function successMock(
  input: Record<string, unknown> = {
    name: tokenName,
    capabilities: ["checks:read", "checks:write"],
    organizationId: "org_123",
  },
): MockedResponse {
  return {
    request: { query: CREATE_API_TOKEN, variables: { input } },
    result: successResult(String(input.name)),
  };
}

function transportFailureMock(): MockedResponse {
  return {
    request: {
      query: CREATE_API_TOKEN,
      variables: {
        input: {
          name: tokenName,
          capabilities: ["checks:read", "checks:write"],
          organizationId: "org_123",
        },
      },
    },
    error: new Error("Failed to fetch"),
  };
}

function renderDialog(mocks: MockedResponse[] = [successMock()]) {
  return render(
    <MockedProvider mocks={mocks}>
      <ConnectAgentDialog {...organization} />
    </MockedProvider>,
  );
}

function renderDialogWithInternalLink(
  mocks: MockedResponse[] = [successMock()],
) {
  return render(
    <MockedProvider mocks={mocks}>
      <div>
        <Link href="/channels?view=active#email">Channels</Link>
        <Link href="/team" target="_self">Team</Link>
        <Link href="/billing" target="billing-window" onClick={(event) => event.preventDefault()}>Billing window</Link>
        <Link href="/account" target="_parent" onClick={(event) => event.preventDefault()}>Account parent</Link>
        <Link href="/organizations" target="_top" onClick={(event) => event.preventDefault()}>Organizations top</Link>
        <Link href="/status-pages" target="_blank" onClick={(event) => event.preventDefault()}>Status pages new tab</Link>
        <ConnectAgentDialog {...organization} />
      </div>
    </MockedProvider>,
  );
}

function renderStrictDialog(mocks: MockedResponse[] = [successMock()]) {
  return render(
    <StrictMode>
      <MockedProvider mocks={mocks}>
        <ConnectAgentDialog {...organization} />
      </MockedProvider>
    </StrictMode>,
  );
}

// Token names start empty and are required, so most flows fill in the name
// the mocks expect. Pass `null` to inspect the untouched form.
async function openDialog({ name = tokenName }: { name?: string | null } = {}) {
  fireEvent.click(screen.getByRole("button", { name: /connect agent/i }));
  const dialog = await screen.findByRole("dialog", { name: /connect agent/i });
  if (name !== null) {
    fireEvent.change(within(dialog).getByLabelText(/token name/i), {
      target: { value: name },
    });
  }
  return dialog;
}

async function createConnection() {
  await openDialog();
  fireEvent.click(screen.getByRole("button", { name: /create token/i }));
  await screen.findByText(plaintext);
}

describe("ConnectAgentDialog", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mockRouterPush.mockReset();
    history.replaceState(null, "", "/dashboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  it("names the organization and makes the fixed authority and exclusions explicit", async () => {
    const dialog = await openDialogWithRender();

    expect(within(dialog).getAllByText("Production").length).toBeGreaterThan(0);
    expect(within(dialog).getByText(/view checks and recent status/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/create, edit, pause, resume, and delete checks/i)).toBeInTheDocument();
    expect(
      within(dialog).getByText(/no access to members, billing, notification channels, or other organizations/i),
    ).toBeInTheDocument();
  });

  it("asks only for a name and expiration, requiring the name before creating", async () => {
    renderDialog();
    const dialog = await openDialog({ name: null });
    const name = within(dialog).getByLabelText(/token name/i);
    const submit = within(dialog).getByRole("button", { name: /create token/i });

    expect(within(dialog).queryByRole("combobox", { name: /agent client/i })).not.toBeInTheDocument();
    expect(name).toHaveValue("");
    expect(submit).toBeDisabled();
    fireEvent.change(name, { target: { value: "   " } });
    expect(submit).toBeDisabled();
    fireEvent.change(name, { target: { value: tokenName } });
    expect(submit).toBeEnabled();
  });

  it("lets the user choose the agent client after the token is created", async () => {
    renderDialog();
    await createConnection();

    expect(screen.getByRole("tab", { name: "Claude Code" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("heading", { name: /try it in claude code/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Codex" }));
    expect(screen.getByRole("tab", { name: "Codex" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("heading", { name: /try it in codex/i })).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent(`${tokenName} is active`);
  });

  it("defaults expiration to Never", async () => {
    const dialog = await openDialogWithRender();
    expect(within(dialog).getByRole("combobox", { name: /expiration/i })).toHaveTextContent("Never");
  });

  it("validates custom expiration as an integer from 1 through 3650", async () => {
    const dialog = await openDialogWithRender();
    fireEvent.click(within(dialog).getByRole("combobox", { name: /expiration/i }));
    await chooseOption("Custom");

    const custom = await within(dialog).findByLabelText(/custom expiration/i);
    fireEvent.change(custom, { target: { value: "30" } });
    expect(custom).toHaveAttribute("aria-describedby", "agent-custom-days-help");
    expect(document.getElementById("agent-custom-days-help")).toBeInTheDocument();
    expect(document.getElementById("agent-custom-days-error")).not.toBeInTheDocument();
    for (const value of ["0", "3651", "1.5"]) {
      fireEvent.change(custom, { target: { value } });
      expect(within(dialog).getByRole("alert")).toHaveTextContent(/whole number from 1 to 3650/i);
      expect(custom).toHaveAttribute(
        "aria-describedby",
        "agent-custom-days-help agent-custom-days-error",
      );
      expect(document.getElementById("agent-custom-days-error")).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: /create token/i })).toBeDisabled();
    }

    fireEvent.change(custom, { target: { value: "3650" } });
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
    expect(custom).toHaveAttribute("aria-describedby", "agent-custom-days-help");
    expect(within(dialog).getByRole("button", { name: /create token/i })).toBeEnabled();
  });

  it("keeps definitive client validation failures outside the credential-risk state", async () => {
    const result = vi.fn(() => successResult(tokenName));
    renderDialog([{ ...successMock(), result }]);
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole("combobox", { name: /expiration/i }));
    await chooseOption("Custom");
    fireEvent.change(await within(dialog).findByLabelText(/custom expiration/i), {
      target: { value: "0" },
    });

    const submit = within(dialog).getByRole("button", {
      name: /create token/i,
    });
    fireEvent.submit(submit.closest("form")!);

    expect(result).not.toHaveBeenCalled();
    expect(
      within(dialog).queryByRole("alert", { name: /token status unknown/i }),
    ).not.toBeInTheDocument();
    expect(dispatchBeforeUnload()).toBe(false);
  });

  it("submits the organization, fixed capabilities, name, and expiration days", async () => {
    renderDialog([
      successMock({
        name: "Deploy bot",
        capabilities: ["checks:read", "checks:write"],
        organizationId: "org_123",
        expirationDays: 30,
      }),
    ]);
    const dialog = await openDialog();
    fireEvent.change(within(dialog).getByLabelText(/token name/i), {
      target: { value: "Deploy bot" },
    });
    fireEvent.click(within(dialog).getByRole("combobox", { name: /expiration/i }));
    await chooseOption("30 days");
    fireEvent.click(within(dialog).getByRole("button", { name: /create token/i }));

    expect(await screen.findByText(plaintext)).toBeInTheDocument();
  });

  it("shows the one-time plaintext result, warnings, six client tabs, and test prompt", async () => {
    renderDialog();
    await createConnection();

    expect(screen.getByText(/cannot be displayed again/i)).toBeInTheDocument();
    expect(screen.getAllByText(/shell history/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/never commit (the )?token or (generated )?config/i)).toBeInTheDocument();
    expect(screen.getByText(/create a 5-minute heartbeat check named nightly-backup/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /copy your token/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /connect your agent/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /try it in claude code/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "GraphQL/cURL" }));
    expect(screen.getByText(/never commit (the )?token or (generated )?config/i)).toBeVisible();
    // The cURL example is itself the test, so no agent prompt is suggested.
    expect(screen.queryByText(/create a 5-minute heartbeat check named nightly-backup/i)).not.toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(6);
    for (const name of ["Claude Code", "Codex", "Gemini CLI", "Cursor", "Universal JSON", "GraphQL/cURL"]) {
      expect(screen.getByRole("tab", { name })).toBeInTheDocument();
    }
  });

  it("explains which generated setups persist the bearer secret", async () => {
    renderDialog();
    await createConnection();

    expect(screen.getByText(/claude cli stores the credential in its mcp config/i)).toBeVisible();

    fireEvent.click(screen.getByRole("tab", { name: "Codex" }));
    expect(screen.getByText(/config file contains the bearer secret/i)).toBeVisible();
    expect(screen.getByText(/user-only permissions/i)).toBeVisible();
    expect(screen.getByText(/revoke.*no longer needed/i)).toBeVisible();

    fireEvent.click(screen.getByRole("tab", { name: "GraphQL/cURL" }));
    expect(screen.getByText(/prompts for the token without putting it in shell history/i)).toBeVisible();
  });

  it("renders generated configuration for all six clients using the normalized public GraphQL URL", async () => {
    renderDialog();
    await createConnection();

    const expected = [
      ["Claude Code", "claude mcp add"],
      ["Codex", "[mcp_servers."],
      ["Gemini CLI", "$SYSTEMVITALS_API_TOKEN"],
      ["Cursor", '"mcpServers"'],
      ["Universal JSON", '"mcpServers"'],
      ["GraphQL/cURL", "curl --request POST"],
    ];
    for (const [tab, fragment] of expected) {
      fireEvent.click(screen.getByRole("tab", { name: tab }));
      expect(await screen.findByText((text) => text.includes(fragment))).toHaveTextContent(
        "http://localhost:8888/graphql",
      );
    }
  });

  it("copies the generated setup and records copied state", async () => {
    renderDialog();
    await createConnection();
    fireEvent.click(screen.getByRole("button", { name: /copy setup/i }));

    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledOnce());
    expect(screen.getByRole("button", { name: /copied/i })).toBeInTheDocument();
  });

  it.each(["Claude Code", "Gemini CLI", "GraphQL/cURL"])(
    "keeps the one-time token guarded after copying %s setup until the token itself is saved",
    async (clientName) => {
      renderDialog();
      await createConnection();
      if (clientName !== "Claude Code") {
        fireEvent.click(screen.getByRole("tab", { name: clientName }));
      }

      fireEvent.click(screen.getByRole("button", { name: /copy setup/i }));
      await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledOnce());
      expect(vi.mocked(navigator.clipboard.writeText).mock.calls[0]?.[0]).not.toContain(
        plaintext,
      );

      fireEvent.click(screen.getByRole("button", { name: /^(done|close)$/i }));
      const confirmation = await screen.findByRole("dialog", {
        name: /close without saving the token/i,
      });
      fireEvent.click(within(confirmation).getByRole("button", { name: /go back/i }));

      fireEvent.click(screen.getByRole("button", { name: /copy token/i }));
      await waitFor(() =>
        expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith(plaintext),
      );
      expect(screen.getByRole("button", { name: /token copied/i })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /^(done|close)$/i }));
      expect(
        screen.queryByRole("dialog", { name: /close without saving the token/i }),
      ).not.toBeInTheDocument();
      expect(screen.queryByText(plaintext)).not.toBeInTheDocument();
    },
  );

  it("accepts an explicit acknowledgement after the user saves the token manually", async () => {
    renderDialog();
    await createConnection();

    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /i saved this one-time token securely/i,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^(done|close)$/i }));

    expect(
      screen.queryByRole("dialog", { name: /close without saving the token/i }),
    ).not.toBeInTheDocument();
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
  });

  it("keeps copied false and shows a generic inline error when Clipboard API is missing", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });
    renderDialog();
    await createConnection();
    fireEvent.click(screen.getByRole("button", { name: /copy setup/i }));

    const alert = await screen.findByRole("alert", { name: /copy failed/i });
    expect(alert).toHaveTextContent(/copy it manually/i);
    expect(alert).not.toHaveTextContent(plaintext);
    expect(screen.queryByRole("button", { name: /copied/i })).not.toBeInTheDocument();
  });

  it("keeps copied false and shows a generic inline error when clipboard write rejects", async () => {
    vi.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(
      new Error(`do not expose ${plaintext}`),
    );
    renderDialog();
    await createConnection();
    fireEvent.click(screen.getByRole("button", { name: /copy setup/i }));

    const alert = await screen.findByRole("alert", { name: /copy failed/i });
    expect(alert).not.toHaveTextContent(plaintext);
    expect(screen.queryByRole("button", { name: /copied/i })).not.toBeInTheDocument();
  });

  it("allows only one mutation during rapid duplicate submission", async () => {
    const result = vi.fn(() => successResult(tokenName));
    renderDialog([
      {
        ...successMock(),
        delay: 20,
        result,
      },
    ]);
    await openDialog();
    const submit = screen.getByRole("button", { name: /create token/i });
    fireEvent.click(submit);
    fireEvent.click(submit);

    await screen.findByText(plaintext);
    expect(result).toHaveBeenCalledOnce();
  });

  it("retains the dialog through every dismiss path while token creation is in flight", async () => {
    renderDialog([
      {
        ...successMock(),
        delay: 80,
      },
    ]);
    await openDialog();
    fireEvent.click(screen.getByRole("button", { name: /create token/i }));

    const cancel = screen.getByRole("button", { name: /cancel/i });
    expect(cancel).toBeDisabled();
    expect(screen.getByRole("button", { name: /creating/i })).toBeDisabled();
    fireEvent.click(cancel);
    fireEvent.keyDown(document, { key: "Escape" });
    const backdrop = document.querySelector<HTMLElement>(
      '[data-slot="dialog-overlay"]',
    );
    expect(backdrop).not.toBeNull();
    fireEvent.pointerDown(backdrop!);
    fireEvent.mouseDown(backdrop!);
    fireEvent.click(backdrop!);

    expect(
      screen.getByRole("dialog", { name: /connect agent/i }),
    ).toBeInTheDocument();
    expect(await screen.findByText(plaintext)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /copy token/i }));
    await screen.findByRole("button", { name: /token copied/i });
    fireEvent.click(screen.getByRole("button", { name: /^(done|close)$/i }));
    expect(screen.queryByText(plaintext)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: /connect agent/i }),
    ).not.toBeInTheDocument();
  });

  it("requires shadcn discard confirmation before closing an uncopied result", async () => {
    renderDialog();
    await createConnection();
    fireEvent.click(screen.getByRole("button", { name: /^(done|close)$/i }));

    const confirmation = await screen.findByRole("dialog", { name: /close without saving the token/i });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.queryByText(plaintext)).not.toBeInTheDocument();
    expect(within(confirmation).getByRole("button", { name: /go back/i })).toHaveFocus();
    expect(within(confirmation).getByText(/can't be shown again/i)).toBeInTheDocument();
    fireEvent.click(within(confirmation).getByRole("button", { name: /go back/i }));
    expect(screen.getByText(plaintext)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^(done|close)$/i })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: /^(done|close)$/i }));
    fireEvent.click(
      within(await screen.findByRole("dialog", { name: /close without saving the token/i })).getByRole(
        "button",
        { name: /close anyway/i },
      ),
    );
    expect(screen.queryByText(plaintext)).not.toBeInTheDocument();
  });

  it("retains the risk warning and blocks dismissal and navigation when the creation response is lost", async () => {
    renderDialogWithInternalLink([transportFailureMock()]);
    const dialog = await openDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: /create token/i }),
    );

    const warning = await screen.findByRole("alert", {
      name: /token status unknown/i,
    });
    expect(warning).toHaveTextContent(/token may have been created/i);
    expect(warning).toHaveTextContent(/one-time secret was not received/i);
    expect(warning).toHaveTextContent(/token list/i);
    expect(warning).not.toHaveTextContent(/failed to fetch|could not be created/i);
    expect(dispatchBeforeUnload()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /^(done|close)$/i }));
    const closeBlocked = await screen.findByRole("dialog", {
      name: /acknowledge potential token/i,
    });
    expect(
      within(closeBlocked).queryByRole("button", {
        name: /discard|leave|continue/i,
      }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      within(closeBlocked).getByRole("button", { name: /go back/i }),
    );

    fireEvent.click(
      document.querySelector<HTMLAnchorElement>(
        'a[href="/channels?view=active#email"]',
      )!,
    );
    expect(
      await screen.findByRole("dialog", {
        name: /acknowledge potential token/i,
      }),
    ).toBeInTheDocument();
    expect(mockRouterPush).not.toHaveBeenCalled();
  });

  it("routes to Access tokens only after acknowledging a potentially created credential", async () => {
    renderDialog([transportFailureMock()]);
    const dialog = await openDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: /create token/i }),
    );

    await screen.findByRole("alert", {
      name: /token status unknown/i,
    });
    const reviewConnections = screen.getByRole("button", {
      name: /review tokens/i,
    });
    expect(reviewConnections).toBeDisabled();

    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /i understand.*token may have been created.*review my tokens/i,
      }),
    );
    expect(reviewConnections).toBeEnabled();
    await waitFor(() => expect(dispatchBeforeUnload()).toBe(false));

    fireEvent.click(reviewConnections);
    expect(mockRouterPush).toHaveBeenCalledWith(
      "/account#personal-access-tokens",
    );
    expect(
      screen.queryByRole("dialog", { name: /connect agent/i }),
    ).not.toBeInTheDocument();
  });

  it("clears copied secrets synchronously on close and never persists them", async () => {
    const localSet = vi.spyOn(Storage.prototype, "setItem");
    const historyPush = vi.spyOn(history, "pushState");
    const { rerender } = renderDialog();
    await createConnection();
    fireEvent.click(screen.getByRole("button", { name: /copy token/i }));
    await screen.findByRole("button", { name: /token copied/i });
    fireEvent.click(screen.getByRole("button", { name: /^(done|close)$/i }));

    expect(screen.queryByText(plaintext)).not.toBeInTheDocument();
    expect(localSet).not.toHaveBeenCalled();
    expect(JSON.stringify(historyPush.mock.calls)).not.toContain(plaintext);
    expect(window.location.pathname).toBe("/dashboard");

    rerender(
      <MockedProvider mocks={[]}>
        <ConnectAgentDialog {...organization} />
      </MockedProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /connect agent/i }));
    expect(screen.queryByText(plaintext)).not.toBeInTheDocument();
  });

  it("never writes the one-time plaintext to Apollo cache", async () => {
    const cache = new InMemoryCache();
    render(
      <MockedProvider mocks={[successMock()]} cache={cache}>
        <ConnectAgentDialog {...organization} />
      </MockedProvider>,
    );
    await createConnection();

    expect(JSON.stringify(cache.extract())).not.toContain(plaintext);
  });

  it("invalidates stale token history so a later list visit loads the created connection", async () => {
    const cache = new InMemoryCache();
    cache.writeQuery({
      query: API_TOKENS,
      data: { apiTokens: [] },
    });
    const createdMetadata = {
      id: "token_123",
      name: tokenName,
      prefix: "svt_new",
      scopes: ["checks:read", "checks:write"],
      organizationId: "org_123",
      organizationName: "Production",
      projectName: null,
      createdAt: "2026-07-24T12:00:00.000Z",
      expiresAt: null,
      lastUsedAt: null,
      revokedAt: null,
    };
    const creation = render(
      <MockedProvider mocks={[successMock()]} cache={cache}>
        <ConnectAgentDialog {...organization} />
      </MockedProvider>,
    );
    await createConnection();
    expect(cache.readQuery({ query: API_TOKENS })).toBeNull();
    expect(JSON.stringify(cache.extract())).not.toContain(plaintext);
    creation.unmount();

    render(
      <MockedProvider
        mocks={[
          {
            request: { query: API_TOKENS },
            result: { data: { apiTokens: [createdMetadata] } },
          },
        ]}
        cache={cache}
      >
        <PersonalAccessTokensSection />
      </MockedProvider>,
    );
    expect(
      await screen.findByRole("listitem", { name: /claude code — production/i }),
    ).toBeInTheDocument();
  });

  it("is StrictMode-safe across repeated real Back cancel and confirm flows", async () => {
    history.pushState(null, "", "/previous");
    history.pushState(null, "", "/dashboard");
    const pushState = vi.spyOn(history, "pushState");
    renderStrictDialog();
    await createConnection();
    await waitFor(() =>
      expect(
        pushState.mock.calls.filter(([state]) =>
          JSON.stringify(state).includes("__systemVitalsAgentSecretGuard"),
        ),
      ).toHaveLength(1),
    );

    history.back();
    const confirmation = await screen.findByRole("dialog", {
      name: /close without saving the token/i,
    });
    fireEvent.click(within(confirmation).getByRole("button", { name: /go back/i }));
    expect(screen.getByText(plaintext)).toBeInTheDocument();

    history.back();
    fireEvent.click(
      within(
        await screen.findByRole("dialog", { name: /close without saving the token/i }),
      ).getByRole("button", { name: /close anyway/i }),
    );

    expect(screen.queryByText(plaintext)).not.toBeInTheDocument();
    await waitFor(() => expect(window.location.pathname).toBe("/previous"));
  });

  it("can close and reopen safely before cleanup Back settles", async () => {
    history.pushState(null, "", "/previous-reopen");
    history.pushState(null, "", "/dashboard");
    renderStrictDialog([successMock(), successMock()]);
    await createConnection();
    fireEvent.click(screen.getByRole("button", { name: /copy token/i }));
    await screen.findByRole("button", { name: /token copied/i });
    fireEvent.click(screen.getByRole("button", { name: /^(done|close)$/i }));

    await createConnection();
    await waitFor(() =>
      expect(
        JSON.stringify(history.state),
      ).toContain("__systemVitalsAgentSecretGuard"),
    );
    history.back();

    expect(
      await screen.findByRole("dialog", { name: /close without saving the token/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText(plaintext)).not.toBeInTheDocument();
  });

  it("intercepts same-origin links in capture phase and preserves the secret on cancel", async () => {
    renderDialogWithInternalLink();
    await createConnection();
    const link = document.querySelector<HTMLAnchorElement>(
      'a[href="/channels?view=active#email"]',
    );
    expect(link).not.toBeNull();

    fireEvent.click(link!);
    const confirmation = await screen.findByRole("dialog", {
      name: /close without saving the token/i,
    });
    fireEvent.click(within(confirmation).getByRole("button", { name: /go back/i }));

    expect(screen.getByText(plaintext)).toBeInTheDocument();
    expect(mockRouterPush).not.toHaveBeenCalled();
  });

  it("intercepts same-origin links as soon as token creation begins", async () => {
    render(
      <MockedProvider mocks={[{ ...successMock(), delay: 200 }]}>
        <div>
          <Link href="/channels">Channels</Link>
          <ConnectAgentDialog {...organization} />
        </div>
      </MockedProvider>,
    );
    await openDialog();
    fireEvent.click(screen.getByRole("button", { name: /create token/i }));
    fireEvent.click(document.querySelector<HTMLAnchorElement>('a[href="/channels"]')!);

    const confirmation = await screen.findByRole("dialog", {
      name: /leave while the token is being created/i,
    });
    expect(
      within(confirmation).getByText(/active token that has never been shown/i),
    ).toBeInTheDocument();
    expect(mockRouterPush).not.toHaveBeenCalled();
  });

  it("intercepts Back as soon as token creation begins", async () => {
    history.pushState(null, "", "/previous-creating");
    history.pushState(null, "", "/dashboard");
    renderDialog([{ ...successMock(), delay: 200 }]);
    await openDialog();
    fireEvent.click(screen.getByRole("button", { name: /create token/i }));

    await waitFor(() =>
      expect(JSON.stringify(history.state)).toContain(
        "__systemVitalsAgentSecretGuard",
      ),
    );
    history.back();

    expect(
      await screen.findByRole("dialog", {
        name: /leave while the token is being created/i,
      }),
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe("/dashboard");
  });

  it("blocks beforeunload from creation start through result display, then releases it", async () => {
    renderDialog([{ ...successMock(), delay: 80 }]);
    await openDialog();

    expect(dispatchBeforeUnload()).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /create token/i }));
    expect(dispatchBeforeUnload()).toBe(true);

    await screen.findByText(plaintext);
    expect(dispatchBeforeUnload()).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /copy token/i }));
    await screen.findByRole("button", { name: /token copied/i });
    await waitFor(() => expect(dispatchBeforeUnload()).toBe(false));
  });

  it("clears the secret before continuing same-origin navigation through Next router", async () => {
    renderDialogWithInternalLink();
    await createConnection();
    const link = document.querySelector<HTMLAnchorElement>(
      'a[href="/channels?view=active#email"]',
    );

    fireEvent.click(link!);
    fireEvent.click(
      within(
        await screen.findByRole("dialog", { name: /close without saving the token/i }),
      ).getByRole("button", { name: /close anyway/i }),
    );

    expect(screen.queryByText(plaintext)).not.toBeInTheDocument();
    expect(mockRouterPush).toHaveBeenCalledWith("/channels?view=active#email");
  });

  it("intercepts _self links but leaves named and browsing-context targets untouched", async () => {
    renderDialogWithInternalLink();
    await createConnection();

    fireEvent.click(document.querySelector<HTMLAnchorElement>('a[href="/team"]')!);
    expect(
      await screen.findByRole("dialog", { name: /close without saving the token/i }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /go back/i }));

    for (const href of ["/billing", "/account", "/organizations", "/status-pages"]) {
      fireEvent.click(document.querySelector<HTMLAnchorElement>(`a[href="${href}"]`)!);
      expect(
        screen.queryByRole("dialog", { name: /close without saving the token/i }),
      ).not.toBeInTheDocument();
    }
  });

  it("removes navigation listeners when the guarded result unmounts", async () => {
    const { unmount } = renderDialog();
    await createConnection();
    unmount();

    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(
      screen.queryByRole("dialog", { name: /close without saving the token/i }),
    ).not.toBeInTheDocument();
  });

  it("does not remove a history guard owned by another workflow", async () => {
    const historyBack = vi.spyOn(history, "back");
    const { unmount } = renderDialog();
    await createConnection();
    await waitFor(() =>
      expect(JSON.stringify(history.state)).toContain(
        "__systemVitalsAgentSecretGuard",
      ),
    );
    history.replaceState(
      { __systemVitalsAgentSecretGuard: "another-owner" },
      "",
      window.location.href,
    );

    unmount();
    expect(historyBack).not.toHaveBeenCalled();
  });
});

async function openDialogWithRender() {
  renderDialog();
  return openDialog();
}

async function chooseOption(name: string) {
  const option = await screen.findByRole("option", { name });
  fireEvent.pointerDown(option);
  fireEvent.pointerUp(option);
  fireEvent.click(option);
}

function dispatchBeforeUnload() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}
