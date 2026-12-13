// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }));

vi.mock("../hooks", () => ({
  useSetSignalStatus: () => ({
    mutate: mocks.mutate,
    reset: vi.fn(),
    isPending: mocks.isPending,
    error: null,
  }),
}));

// Radix Select and Dialog render through portals; native stand-ins let the
// test drive onValueChange and see the dialog body directly.
vi.mock("@/components/ui/select", () => ({
  Select: ({
    value,
    onValueChange,
    children,
  }: {
    value: string;
    onValueChange: (v: string) => void;
    children: React.ReactNode;
  }) => (
    <select value={value} onChange={(e) => onValueChange(e.target.value)}>
      <option value="" />
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => (
    <option value={value}>{children}</option>
  ),
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null,
  DialogContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  DialogHeader: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  DialogDescription: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { SignalStatusControl, shortRef } from "./signal-status-control";

afterEach(() => {
  cleanup();
  mocks.mutate.mockReset();
  mocks.isPending = false;
});

describe("SignalStatusControl", () => {
  it("saves against the status seen when the dialog opened", () => {
    const props = { projectId: "p1", signalId: "s1", title: "Tool times out" };
    const { rerender } = render(<SignalStatusControl {...props} status="open" />);

    const [statusSelect] = screen.getAllByRole("combobox");
    fireEvent.change(statusSelect, { target: { value: "resolved" } });
    expect(screen.getByRole("dialog")).toBeTruthy();

    // Someone else dismisses the signal while the dialog is open.
    rerender(<SignalStatusControl {...props} status="dismissed" />);

    const reasonSelect = screen.getAllByRole("combobox")[1];
    fireEvent.change(reasonSelect, { target: { value: "fixed_by_pr" } });
    fireEvent.click(screen.getByRole("button", { name: "Resolve" }));

    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate.mock.calls[0][0]).toEqual({
      change: { status: "resolved", reason: "fixed_by_pr", note: null },
      expectedStatus: "open",
    });
  });

  it("reopens against the current status without a dialog", () => {
    render(
      <SignalStatusControl projectId="p1" signalId="s1" title="Tool times out" status="resolved" />,
    );
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "open" } });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.mutate.mock.calls[0][0]).toEqual({
      change: { status: "open" },
      expectedStatus: "resolved",
    });
  });

  it("disables Cancel while the status save is pending", () => {
    mocks.isPending = true;
    render(
      <SignalStatusControl projectId="p1" signalId="s1" title="Tool times out" status="open" />,
    );
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "resolved" } });

    const cancelButton = screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement;
    expect(cancelButton.disabled).toBe(true);
  });

  describe("resolving in the next version", () => {
    const props = { projectId: "p1", signalId: "s1", title: "Tool times out" };
    const openResolve = () => {
      fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "resolved" } });
      fireEvent.change(screen.getAllByRole("combobox")[1], { target: { value: "fixed_by_pr" } });
    };
    const nextVersion = () =>
      screen.getByRole("radio", { name: /A new version has this problem/ }) as HTMLInputElement;

    it("sends the mode only when chosen, naming the versions it will ignore", () => {
      render(<SignalStatusControl {...props} status="open" versionRefs={["9c1e4f2", "v1.4.2"]} />);
      openResolve();
      expect(screen.getByRole("dialog").textContent).toContain("Hits from 9c1e4f2 and v1.4.2");
      fireEvent.click(nextVersion());
      fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
      expect(mocks.mutate.mock.calls[0][0].change).toEqual({
        status: "resolved",
        reason: "fixed_by_pr",
        note: null,
        mode: "next_version",
      });
    });

    it("cannot be chosen without versions, and says what to send", () => {
      render(<SignalStatusControl {...props} status="open" />);
      openResolve();
      expect(nextVersion().disabled).toBe(true);
      expect(screen.getByRole("dialog").textContent).toContain("report a git ref");
    });

    it("cannot be chosen when a ref is a branch name, and names it", () => {
      render(<SignalStatusControl {...props} status="open" versionRefs={["9c1e4f2", "main"]} />);
      openResolve();
      expect(nextVersion().disabled).toBe(true);
      expect(screen.getByRole("dialog").textContent).toContain("main is a branch name, not a version");
    });

    it("is not offered when dismissing", () => {
      render(<SignalStatusControl {...props} status="open" versionRefs={["9c1e4f2"]} />);
      fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "dismissed" } });
      expect(screen.queryByRole("radio")).toBeNull();
    });

    it("says which versions a resolved signal ignores", () => {
      render(
        <SignalStatusControl {...props} status="resolved" resolvedRefs={["a1b2c3d", "b2c3d4e"]} />,
      );
      expect(document.body.textContent).toContain(
        "Resolved in the next version: hits from a1b2c3d and b2c3d4e do not reopen it.",
      );
    });

    it("shortens a full commit SHA and leaves tags alone", () => {
      expect(shortRef("9c1e4f2a7b3d5e6f8091a2b3c4d5e6f708192a3b")).toBe("9c1e4f2");
      expect(shortRef("v1.4.2")).toBe("v1.4.2");
      expect(shortRef("9c1e4f2")).toBe("9c1e4f2");
    });
  });
});
