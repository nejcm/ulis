import { describe, expect, it, spyOn } from "bun:test";

import { ConsentGate, type ConsentRow, type ConsentScrollRegion, type RowExtent } from "./consent-gate.js";
import { createInitialState, type TuiState } from "./state-model.js";

class FakeRegion implements ConsentScrollRegion {
  viewportTop = 0;
  viewportHeight = 10;
  scrollTop = 0;
  private readonly rows = new Map<string, RowExtent>();

  setExtent(id: string, extent: RowExtent): void {
    this.rows.set(id, extent);
  }

  extentOf(id: string): RowExtent | undefined {
    return this.rows.get(id);
  }
}

function reviewState(remoteCommands: readonly string[]): TuiState {
  const state = createInitialState();
  state.screen = "installReview";
  state.cursor = 0;
  state.remoteCommands = remoteCommands;
  state.remoteCommandSource = "https://example.com/setup.git";
  return state;
}

describe("ConsentGate", () => {
  it("blocks a review start until every remote command row has been seen", () => {
    const gate = new ConsentGate();
    const state = reviewState(["curl | sh", "rm -rf /tmp/x"]);

    const selectedRegion = new FakeRegion();
    selectedRegion.setExtent("selected", { top: 0, height: 1 });
    const selectedRow: ConsentRow = [selectedRegion, "selected"];

    const commandRegion = new FakeRegion();
    commandRegion.viewportHeight = 5;
    commandRegion.setExtent("row1", { top: 0, height: 5 });
    commandRegion.setExtent("row2", { top: 5, height: 5 });
    const commandRows: ConsentRow[] = [
      [commandRegion, "row1"],
      [commandRegion, "row2"],
    ];

    gate.notePainted();
    gate.setRows(commandRows, []);

    expect(gate.isReviewStart(state)).toBe(true);
    expect(gate.hasRemoteReviewConsent(state)).toBe(true);

    gate.markVisibleConsentRows();
    expect(gate.consentRowWasSeen("row1")).toBe(true);
    expect(gate.consentRowWasSeen("row2")).toBe(false);
    expect(gate.allConsentCommandsSeen()).toBe(false);
    expect(gate.reviewStartCanProceed(selectedRow)).toBe(false);

    commandRegion.viewportTop = 5;
    gate.markVisibleConsentRows();
    expect(gate.consentRowWasSeen("row2")).toBe(true);
    expect(gate.allConsentCommandsSeen()).toBe(true);
    expect(gate.reviewStartCanProceed(selectedRow)).toBe(true);
  });

  it("re-arms the gate when the reviewed content's signature changes", () => {
    const gate = new ConsentGate();
    const state = reviewState(["curl | sh"]);

    const selectedRegion = new FakeRegion();
    selectedRegion.setExtent("selected", { top: 0, height: 1 });
    const selectedRow: ConsentRow = [selectedRegion, "selected"];

    const commandRegion = new FakeRegion();
    commandRegion.setExtent("row1", { top: 0, height: 5 });
    const commandRows: ConsentRow[] = [[commandRegion, "row1"]];

    gate.setRows(commandRows, []);
    gate.syncSignature(80, state);
    gate.notePainted();
    gate.markVisibleConsentRows();
    expect(gate.allConsentCommandsSeen()).toBe(true);
    expect(gate.reviewStartCanProceed(selectedRow)).toBe(true);

    state.remoteCommandSource = "https://example.com/other.git";
    gate.syncSignature(80, state);
    expect(gate.allConsentCommandsSeen()).toBe(false);
    expect(gate.reviewStartCanProceed(selectedRow)).toBe(false);

    gate.markVisibleConsentRows();
    expect(gate.allConsentCommandsSeen()).toBe(true);
    expect(gate.reviewStartCanProceed(selectedRow)).toBe(false);

    gate.notePainted();
    expect(gate.reviewStartCanProceed(selectedRow)).toBe(true);
  });

  it("does not count a restore as painted, even once the cooldown has elapsed", () => {
    const gate = new ConsentGate();
    const state = reviewState(["curl | sh"]);

    const selectedRegion = new FakeRegion();
    selectedRegion.setExtent("selected", { top: 0, height: 1 });
    const selectedRow: ConsentRow = [selectedRegion, "selected"];

    const commandRegion = new FakeRegion();
    commandRegion.setExtent("row1", { top: 0, height: 5 });
    const commandRows: ConsentRow[] = [[commandRegion, "row1"]];

    gate.notePainted();
    gate.setRows(commandRows, []);
    gate.markVisibleConsentRows();
    expect(gate.reviewStartCanProceed(selectedRow)).toBe(true);

    gate.blockReviewStart(state);
    expect(state.notice).toBe("Remote command review restored. Press Enter again to start.");

    const now = spyOn(performance, "now").mockReturnValue(performance.now() + 100_000);
    try {
      expect(gate.reviewStartCanProceed(selectedRow)).toBe(false);

      gate.notePainted();
      expect(gate.reviewStartCanProceed(selectedRow)).toBe(true);
    } finally {
      now.mockRestore();
    }
  });

  it("does not count a row as seen if the scroll jumps straight to its bottom", () => {
    const gate = new ConsentGate();

    const selectedRegion = new FakeRegion();
    selectedRegion.setExtent("selected", { top: 0, height: 1 });
    const selectedRow: ConsentRow = [selectedRegion, "selected"];

    const commandRegion = new FakeRegion();
    commandRegion.viewportHeight = 5;
    commandRegion.setExtent("row1", { top: 0, height: 20 });
    const commandRows: ConsentRow[] = [[commandRegion, "row1"]];

    gate.notePainted();
    gate.setRows(commandRows, []);

    gate.markVisibleConsentRows();
    expect(gate.consentRowWasSeen("row1")).toBe(false);

    commandRegion.viewportTop = 15;
    gate.markVisibleConsentRows();
    expect(gate.consentRowWasSeen("row1")).toBe(false);
    expect(gate.reviewStartCanProceed(selectedRow)).toBe(false);

    commandRegion.viewportTop = 5;
    gate.markVisibleConsentRows();
    commandRegion.viewportTop = 10;
    gate.markVisibleConsentRows();
    commandRegion.viewportTop = 15;
    gate.markVisibleConsentRows();
    expect(gate.consentRowWasSeen("row1")).toBe(true);
  });

  it("blocks a start when the selected row is only partially visible", () => {
    const gate = new ConsentGate();

    gate.notePainted();
    gate.setRows([], []);

    const selectedRegion = new FakeRegion();
    selectedRegion.viewportHeight = 5;
    selectedRegion.setExtent("selected", { top: 3, height: 5 });
    const selectedRow: ConsentRow = [selectedRegion, "selected"];

    expect(gate.rowIsFullyVisible(selectedRow)).toBe(false);
    expect(gate.reviewStartCanProceed(selectedRow)).toBe(false);

    selectedRegion.viewportHeight = 10;
    expect(gate.rowIsFullyVisible(selectedRow)).toBe(true);
    expect(gate.reviewStartCanProceed(selectedRow)).toBe(true);
  });

  it("blocks a start when a warning row is not fully visible, even once every command row is seen", () => {
    const gate = new ConsentGate();

    const selectedRegion = new FakeRegion();
    selectedRegion.setExtent("selected", { top: 0, height: 1 });
    const selectedRow: ConsentRow = [selectedRegion, "selected"];

    const commandRegion = new FakeRegion();
    commandRegion.setExtent("row1", { top: 0, height: 5 });
    const commandRows: ConsentRow[] = [[commandRegion, "row1"]];

    const warningRegion = new FakeRegion();
    warningRegion.viewportHeight = 5;
    warningRegion.setExtent("warn1", { top: 3, height: 5 });
    const warningRows: ConsentRow[] = [[warningRegion, "warn1"]];

    gate.notePainted();
    gate.setRows(commandRows, warningRows);
    gate.markVisibleConsentRows();
    expect(gate.allConsentCommandsSeen()).toBe(true);

    expect(gate.reviewStartCanProceed(selectedRow)).toBe(false);

    warningRegion.viewportHeight = 10;
    expect(gate.reviewStartCanProceed(selectedRow)).toBe(true);
  });
});
