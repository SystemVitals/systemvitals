import { fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { Hero } from "./hero";

describe("Hero", () => {
  it("simulates an outage and a recovery without creating a real check", () => {
    render(<Hero />);
    expect(screen.getByRole("status")).toHaveTextContent("All systems operational");
    fireEvent.click(screen.getByRole("button", { name: "Simulate outage" }));
    expect(screen.getByRole("status")).toHaveTextContent("1 check down");
    fireEvent.click(screen.getByRole("button", { name: "Restore service" }));
    expect(screen.getByRole("status")).toHaveTextContent("Checkout API recovered");
  });

  it("renders the tagline headline and a Start free CTA to /signup", () => {
    render(<Hero />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Investigate with AI/i);
    expect(screen.getByRole("link", { name: "See AI tools" })).toHaveAttribute("href", "/#mcp");
    const cta = screen.getByRole("link", { name: /start free/i });
    expect(cta.getAttribute("href")).toBe("/signup");
  });
});
