import { PRESET_INSTALL_REVIEW_START_ROW, type TuiState } from "./state-model.js";

const REVIEW_RESTORE_COOLDOWN_MS = 400;

export interface RowExtent {
  readonly top: number;
  readonly height: number;
}

export interface ConsentScrollRegion {
  readonly viewportTop: number;
  readonly viewportHeight: number;
  scrollTop: number;
  extentOf(id: string): RowExtent | undefined;
}

export type ConsentRow = readonly [ConsentScrollRegion, string];

export class ConsentGate {
  private commandRows: readonly ConsentRow[] = [];
  private warningRows: readonly ConsentRow[] = [];
  private seenUntil = new Map<string, number>();
  private signature = "";
  private restoredAt = Number.NEGATIVE_INFINITY;
  private paintedAfterRestore = false;
  private gateNotice = "";

  setRows(commandRows: readonly ConsentRow[], warningRows: readonly ConsentRow[]): void {
    this.commandRows = commandRows;
    this.warningRows = warningRows;
  }

  isReviewStart(state: TuiState): boolean {
    return (
      (state.screen === "installReview" && state.cursor === 0) ||
      (state.screen === "presetInstallReview" && state.cursor === PRESET_INSTALL_REVIEW_START_ROW)
    );
  }

  hasRemoteReviewConsent(state: TuiState): boolean {
    return (state.screen === "installReview" || state.screen === "presetInstallReview") && this.commandRows.length > 0;
  }

  private currentConsentSignature(rendererWidth: number, state: TuiState): string {
    if (state.screen !== "installReview" && state.screen !== "presetInstallReview") return "";
    return JSON.stringify([rendererWidth, state.screen, state.remoteCommandSource, state.remoteCommands]);
  }

  syncSignature(rendererWidth: number, state: TuiState): void {
    const nextSignature = this.currentConsentSignature(rendererWidth, state);
    if (nextSignature === this.signature) return;
    this.signature = nextSignature;
    this.seenUntil.clear();
    this.restoredAt = Number.NEGATIVE_INFINITY;
    this.paintedAfterRestore = false;
    this.gateNotice = "";
  }

  // Repaint before scrolling to the unseen row: the scroll reads geometry that the repaint rebuilds.
  blockReviewStart(state: TuiState): boolean {
    const count = this.commandRows.length;
    const allSeen = this.allConsentCommandsSeen();
    const nextNotice =
      count === 0
        ? "Start action restored. Press Enter again to continue."
        : allSeen
          ? "Remote command review restored. Press Enter again to start."
          : `Review all ${count} remote command${count === 1 ? "" : "s"} before starting.`;
    if (state.notice === "" || state.notice === this.gateNotice) {
      state.notice = nextNotice;
      this.gateNotice = nextNotice;
    }

    this.restoredAt = performance.now();
    this.paintedAfterRestore = false;
    return count > 0 && !allSeen;
  }

  scrollToFirstUnseenConsentRow(): void {
    const row = this.commandRows.find((candidate) => !this.consentRowWasSeen(candidate[1]));
    if (!row) return;
    const [region, id] = row;
    const extent = region.extentOf(id);
    if (!extent) return;
    region.scrollTop += extent.top + (this.seenUntil.get(id) ?? 0) - region.viewportTop;
  }

  rowIsFullyVisible(row: ConsentRow | undefined): boolean {
    if (!row) return false;
    const [region, id] = row;
    const extent = region.extentOf(id);
    if (!extent) return false;
    return extent.top >= region.viewportTop && extent.top + extent.height <= region.viewportTop + region.viewportHeight;
  }

  // Contiguous only: a jump to the bottom must not count the skipped middle as seen.
  markVisibleConsentRows(): void {
    for (const [region, id] of this.commandRows) {
      const extent = region.extentOf(id);
      if (!extent) continue;
      const viewportTop = region.viewportTop;
      const viewportBottom = viewportTop + region.viewportHeight;
      const targetTop = extent.top;
      const targetBottom = targetTop + extent.height;
      if (targetTop >= viewportBottom || targetBottom <= viewportTop) continue;
      const visibleStart = Math.max(0, viewportTop - targetTop);
      const visibleEnd = Math.min(extent.height, viewportBottom - targetTop);
      const seenUntil = this.seenUntil.get(id) ?? 0;
      if (visibleStart <= seenUntil) this.seenUntil.set(id, Math.max(seenUntil, visibleEnd));
    }
  }

  notePainted(): void {
    this.paintedAfterRestore = true;
  }

  consentRowWasSeen(id: string): boolean {
    const row = this.commandRows.find((candidate) => candidate[1] === id);
    if (!row) return false;
    const extent = row[0].extentOf(id);
    return extent != null && (this.seenUntil.get(id) ?? 0) >= extent.height;
  }

  allConsentCommandsSeen(): boolean {
    return this.commandRows.length > 0 && this.commandRows.every(([, id]) => this.consentRowWasSeen(id));
  }

  reviewStartCanProceed(selectedRow: ConsentRow | undefined): boolean {
    const hasRemoteConsent = this.warningRows.length > 0 || this.commandRows.length > 0;
    if (!this.rowIsFullyVisible(selectedRow)) return false;
    if (!hasRemoteConsent) return true;
    return (
      this.warningRows.every((row) => this.rowIsFullyVisible(row)) &&
      this.allConsentCommandsSeen() &&
      this.paintedAfterRestore &&
      performance.now() - this.restoredAt >= REVIEW_RESTORE_COOLDOWN_MS
    );
  }
}
