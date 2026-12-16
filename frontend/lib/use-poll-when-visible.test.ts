import { fireEvent, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePollWhenVisible } from "./use-poll-when-visible";

afterEach(() => { vi.restoreAllMocks(); });

it("slows the favicon poll while hidden, pauses ordinary checks and refreshes on return", () => {
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const indicator = {
    startPolling: vi.fn(),
    stopPolling: vi.fn(),
    refetch: vi.fn().mockResolvedValue({}),
  };
  const check = { startPolling: vi.fn(), stopPolling: vi.fn() };
  const view = renderHook(() => {
    usePollWhenVisible(indicator, 15_000, 60_000);
    usePollWhenVisible(check, 15_000);
  });
  expect(indicator.startPolling).toHaveBeenLastCalledWith(15_000);
  expect(indicator.refetch).not.toHaveBeenCalled();
  visibility.mockReturnValue("hidden");
  fireEvent(document, new Event("visibilitychange"));
  expect(indicator.startPolling).toHaveBeenLastCalledWith(60_000);
  expect(check.stopPolling).toHaveBeenCalledOnce();
  visibility.mockReturnValue("visible");
  fireEvent(document, new Event("visibilitychange"));
  expect(indicator.startPolling).toHaveBeenLastCalledWith(15_000);
  expect(indicator.refetch).toHaveBeenCalledOnce();
  view.unmount();
  expect(indicator.stopPolling).toHaveBeenCalledOnce();
});
