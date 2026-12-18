import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import ConsentPage from "./page";

let mockUser: { email: string } | null = { email: "a@b.c" };
let mockAuthLoading = false;
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: mockUser, loading: mockAuthLoading }),
}));

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  useSearchParams: () => new URLSearchParams("request=req1"),
}));

let queryResult: {
  data?: unknown;
  loading: boolean;
  error?: Error;
};
const useQueryMock = vi.fn<(...args: unknown[]) => typeof queryResult>(() => queryResult);
const approve = vi.fn();
const deny = vi.fn();
let approveLoading = false;
let denyLoading = false;
vi.mock("@apollo/client/react", () => ({
  useQuery: (...args: unknown[]) => useQueryMock(...args),
  useMutation: (doc: { definitions: { name?: { value: string } }[] }) => [
    doc.definitions[0].name?.value === "ApproveOAuthAuthorization"
      ? approve
      : deny,
    {
      loading:
        doc.definitions[0].name?.value === "ApproveOAuthAuthorization"
          ? approveLoading
          : denyLoading,
    },
  ],
}));

const request = {
  id: "req1",
  clientName: "Claude",
  clientHost: "claude.ai",
  scope: "health:read",
  expiresAt: "2026-12-18T12:00:00Z",
};
const credentials = {
  context: { fetchOptions: { credentials: "include" } },
};

const assign = vi.fn();

describe("OAuth consent page", () => {
  beforeEach(() => {
    mockUser = { email: "a@b.c" };
    mockAuthLoading = false;
    approveLoading = false;
    denyLoading = false;
    queryResult = { data: { oauthAuthorizationRequest: request }, loading: false };
    replace.mockClear();
    assign.mockClear();
    approve.mockReset();
    deny.mockReset();
    useQueryMock.mockClear();
    Object.defineProperty(window, "location", {
      value: { assign },
      writable: true,
    });
  });

  it("shows the client, read-only access and limits", () => {
    render(<ConsentPage />);
    expect(screen.getByText("Claude (claude.ai)")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Read check status, outage evidence and uptime across all organizations you belong to.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Cannot see check URLs, secrets or runbooks, and cannot change anything/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Only approve if you just started connecting SystemVitals from Claude.",
      ),
    ).toBeInTheDocument();
  });

  it("queries network-only with credentials", () => {
    render(<ConsentPage />);
    expect(useQueryMock.mock.calls[0][1]).toMatchObject({
      variables: { id: "req1" },
      fetchPolicy: "network-only",
      ...credentials,
    });
  });

  it("approve sends credentials, no-cache, then assigns the redirect", async () => {
    approve.mockResolvedValue({
      data: { approveOAuthAuthorization: { redirectUrl: "https://claude.ai/cb?code=x" } },
    });
    render(<ConsentPage />);
    fireEvent.click(screen.getByRole("button", { name: /approve/i }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith("https://claude.ai/cb?code=x"),
    );
    expect(approve).toHaveBeenCalledWith({
      variables: { id: "req1" },
      fetchPolicy: "no-cache",
      ...credentials,
    });
  });

  it("deny assigns the deny URL", async () => {
    deny.mockResolvedValue({
      data: { denyOAuthAuthorization: { redirectUrl: "https://claude.ai/cb?error=access_denied" } },
    });
    render(<ConsentPage />);
    fireEvent.click(screen.getByRole("button", { name: /deny/i }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        "https://claude.ai/cb?error=access_denied",
      ),
    );
    expect(deny).toHaveBeenCalledWith({
      variables: { id: "req1" },
      fetchPolicy: "no-cache",
      ...credentials,
    });
  });

  it("approve in flight disables both buttons", () => {
    approveLoading = true;
    render(<ConsentPage />);
    expect(screen.getByRole("button", { name: /approving/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^deny$/i })).toBeDisabled();
  });

  it("deny in flight disables both buttons", () => {
    denyLoading = true;
    render(<ConsentPage />);
    expect(screen.getByRole("button", { name: /denying/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^approve$/i })).toBeDisabled();
  });

  it("keeps both buttons disabled after a successful decision", async () => {
    approve.mockResolvedValue({
      data: { approveOAuthAuthorization: { redirectUrl: "https://claude.ai/cb?code=x" } },
    });
    render(<ConsentPage />);
    fireEvent.click(screen.getByRole("button", { name: /approve/i }));
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: /^approve$/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^deny$/i })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /^approve$/i }));
    expect(approve).toHaveBeenCalledTimes(1);
  });

  it("refuses to navigate to a non-http(s) redirect", async () => {
    approve.mockResolvedValue({
      data: { approveOAuthAuthorization: { redirectUrl: "javascript:alert(1)" } },
    });
    render(<ConsentPage />);
    fireEvent.click(screen.getByRole("button", { name: /approve/i }));
    expect(
      await screen.findByText(
        "This sign-in link has expired. Start again from Claude or ChatGPT.",
      ),
    ).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
  });

  it("sends a logged-out user to login with next", () => {
    mockUser = null;
    render(<ConsentPage />);
    expect(replace).toHaveBeenCalledWith(
      "/login?next=%2Foauth%2Fconsent%3Frequest%3Dreq1",
    );
    expect(
      screen.queryByRole("button", { name: /approve/i }),
    ).not.toBeInTheDocument();
  });

  it("shows the expired message with no Approve button", () => {
    queryResult = {
      loading: false,
      error: new Error("Authorization request expired"),
    };
    render(<ConsentPage />);
    expect(
      screen.getByText(
        "This sign-in link has expired. Start again from Claude or ChatGPT.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /approve/i }),
    ).not.toBeInTheDocument();
  });

  it("shows an error dialog when approving fails unexpectedly", async () => {
    approve.mockRejectedValue(new Error("boom"));
    render(<ConsentPage />);
    fireEvent.click(screen.getByRole("button", { name: /approve/i }));
    expect(await screen.findByText(/something went wrong/i)).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
  });
});
