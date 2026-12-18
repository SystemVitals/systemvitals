import { afterEach, describe, expect, it, vi } from "vitest";
import { CredentialForbiddenError, CredentialRejectedError, makeGql } from "../src/gql.js";

const apiUrl = "https://api.example.test/graphql";
const token = `svo_${"z".repeat(43)}`;

function answer(response: Response) {
  const fetchMock = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("makeGql", () => {
  it("maps an UNAUTHENTICATED GraphQL error to a CredentialRejectedError", async () => {
    const fetchMock = answer(
      Response.json({
        errors: [{ message: "Credential revoked", extensions: { code: "UNAUTHENTICATED" } }],
      }),
    );
    const error = await makeGql(apiUrl, token)("query { apiCredential { authKind } }").catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(CredentialRejectedError);
    expect((error as Error).message).toBe(
      "SystemVitals credential was revoked. Create a new agent connection and update SYSTEMVITALS_API_TOKEN.",
    );
    const [, init] = fetchMock.mock.calls[0];
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${token}`);
  });

  it("maps HTTP 401 to a CredentialRejectedError", async () => {
    answer(new Response("", { status: 401 }));
    await expect(makeGql(apiUrl, token)("query { x }")).rejects.toBeInstanceOf(
      CredentialRejectedError,
    );
  });

  it.each([
    [
      "a FORBIDDEN GraphQL error",
      Response.json({
        errors: [{ message: "Forbidden resource", extensions: { code: "FORBIDDEN" } }],
      }),
    ],
    ["a forbidden message", Response.json({ errors: [{ message: "Forbidden" }] })],
    ["HTTP 403", new Response("", { status: 403 })],
  ])("maps %s to a CredentialForbiddenError", async (_case, response) => {
    answer(response);
    const error = await makeGql(apiUrl, token)("query { x }").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CredentialForbiddenError);
    expect(error).not.toBeInstanceOf(CredentialRejectedError);
  });

  it("keeps other failures as plain errors without OAuth secrets", async () => {
    answer(
      Response.json({
        errors: [
          {
            message: `Resolver exploded with ${token} and svr_refresh-secret`,
            extensions: { code: "INTERNAL_SERVER_ERROR" },
          },
        ],
      }),
    );
    const error = await makeGql(apiUrl, token)("query { x }").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(CredentialRejectedError);
    expect(error).not.toBeInstanceOf(CredentialForbiddenError);
    expect((error as Error).message).not.toContain(token);
    expect((error as Error).message).not.toContain("svr_refresh-secret");
    expect((error as Error).message).toContain("[redacted]");
  });
});
