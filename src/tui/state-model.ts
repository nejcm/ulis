import { PLATFORMS, type Platform } from "../platforms.js";
import type { PresetListEntry } from "../presets.js";
import type { ResolvedPreset } from "../utils/resolve-presets.js";
import { resetDuplicateKeyTracking } from "./key-codes.js";

export type TuiScreen =
  | "flow"
  | "plan"
  | "source"
  | "customSource"
  | "customPresetSource"
  | "presets"
  | "platforms"
  | "missingSource"
  | "installReview"
  | "presetInstallReview"
  | "running"
  | "result";

export type TuiAction = "validate" | "presetValidate" | "build" | "install" | "presetInstall" | "init";
export type TuiFlow = "project" | "global" | "custom" | "presetsOnly";
export type SourceMode = "project" | "global" | "custom";
export type DestinationMode = "project" | "global";
export type PresetSourceMode = "auto" | "project" | "global" | "custom";
export type TuiPreferenceScope = TuiFlow;

export interface PlannedSource {
  readonly sourceDir: string;
  readonly destBase: string;
  readonly sourceMode: SourceMode;
  readonly destinationMode: DestinationMode;
  readonly sourceExists: boolean;
  readonly globalInstall?: boolean;
  readonly remote: boolean;
}

export interface TuiFlowPreferences {
  readonly destinationMode?: DestinationMode;
  readonly customSource?: string;
  readonly customPresetSource?: string;
  readonly recentCustomSources?: readonly string[];
  readonly platforms?: readonly Platform[];
  readonly selectedPresetNames?: readonly string[];
  readonly presetSourceMode?: PresetSourceMode;
  readonly backup?: boolean;
  readonly prune?: boolean;
  readonly rebuild?: boolean;
  readonly presetInstallExtensions?: boolean;
  readonly skipExternalSkills?: boolean;
}

export interface TuiState {
  screen: TuiScreen;
  cursor: number;
  runningSpinnerFrame: number;
  flow: TuiFlow;
  sourceMode: SourceMode;
  destinationMode: DestinationMode;
  customSource: string;
  customPresetSource: string;
  remoteCommands: readonly string[];
  remoteCommandSource: string;
  recentCustomSources: string[];
  textInput: string;
  platforms: Platform[];
  availablePresets: readonly PresetListEntry[];
  selectedPresetNames: string[];
  presetSourceMode: PresetSourceMode;
  backup: boolean;
  prune: boolean;
  rebuild: boolean;
  presetInstallExtensions: boolean;
  skipExternalSkills: boolean;
  flowPreferences: Partial<Record<TuiPreferenceScope, TuiFlowPreferences>>;
  logs: string[];
  notice: string;
  resultTitle: string;
  resultMessage: string;
  pendingAction?: Exclude<TuiAction, "init">;
}

// The screen opens on this row, not on a toggle, so a confirming Enter never flips an option.
export const PRESET_INSTALL_REVIEW_START_ROW = 3;

export const PRESET_INSTALL_REVIEW_BACK_ROW = PRESET_INSTALL_REVIEW_START_ROW + 1;

export interface PreparedRemoteInstall {
  readonly action: "install" | "presetInstall";
  readonly fingerprint: string;
  readonly sourceDir?: string;
  readonly commands: readonly string[];
  readonly presets: readonly ResolvedPreset[];
  readonly cleanup: () => void;
}

export type TuiEffect = { readonly discardRemoteReview?: true } & (
  | { readonly type: "none" }
  | { readonly type: "exit"; readonly code: number }
  | { readonly type: "cancelRunning" }
  | { readonly type: "start"; readonly action: Exclude<TuiAction, "init"> }
  | { readonly type: "initSource" }
  | { readonly type: "loadCustomPresetSource"; readonly path: string }
  | { readonly type: "pasteClipboard" }
  | { readonly type: "prepareRemoteInstall"; readonly action: "install" | "presetInstall" }
);

export type PlanItemId =
  | "presets"
  | "source"
  | "platforms"
  | "destination"
  | "presetExtensions"
  | "skipExternalSkills"
  | "prune"
  | "rebuild"
  | "backup"
  | "validate"
  | "build"
  | "install"
  | "back";

export interface PlanItem {
  readonly id: PlanItemId;
  readonly label: string;
  readonly breakAfter?: true;
}

export function assertNeverPlanItemId(id: never): never {
  throw new Error(`Unhandled plan item id: ${id as string}`);
}

export const DASHBOARD_ITEMS: readonly PlanItem[] = [
  { id: "presets", label: "Preset layers" },
  { id: "source", label: "Base source" },
  { id: "platforms", label: "Platforms" },
  { id: "destination", label: "Install destination", breakAfter: true },
  { id: "skipExternalSkills", label: "Skip external skills" },
  { id: "prune", label: "Prune stale ULIS-installed entries" },
  { id: "rebuild", label: "Use latest build output" },
  { id: "backup", label: "Backup", breakAfter: true },
  { id: "validate", label: "Validate" },
  { id: "build", label: "Build only" },
  { id: "install", label: "Install", breakAfter: true },
  { id: "back", label: "Back to start" },
];

export const PRESET_ONLY_PLAN_ITEMS: readonly PlanItem[] = [
  { id: "presets", label: "Preset sources" },
  { id: "platforms", label: "Platforms" },
  { id: "destination", label: "Install destination", breakAfter: true },
  { id: "presetExtensions", label: "Run preset extensions" },
  { id: "skipExternalSkills", label: "Skip external skills" },
  { id: "prune", label: "Prune stale ULIS-installed entries" },
  { id: "backup", label: "Backup", breakAfter: true },
  { id: "validate", label: "Validate" },
  { id: "install", label: "Install", breakAfter: true },
  { id: "back", label: "Back to start" },
];

export const FLOW_ITEMS = [
  "Update this project",
  "Update global configs",
  "Use custom source",
  "Install presets only",
  "Quit",
] as const;

export function createInitialState(availablePresets: readonly PresetListEntry[] = []): TuiState {
  resetDuplicateKeyTracking();
  return {
    screen: "flow",
    cursor: 0,
    runningSpinnerFrame: 0,
    flow: "project",
    sourceMode: "project",
    destinationMode: "project",
    customSource: "",
    customPresetSource: "",
    remoteCommands: [],
    remoteCommandSource: "",
    recentCustomSources: [],
    textInput: "",
    platforms: [...PLATFORMS],
    availablePresets,
    selectedPresetNames: [],
    presetSourceMode: "auto",
    backup: true,
    prune: true,
    rebuild: true,
    presetInstallExtensions: true,
    skipExternalSkills: false,
    flowPreferences: {},
    logs: [],
    notice: "",
    resultTitle: "",
    resultMessage: "",
  };
}

type ActionTitleKey = Exclude<TuiEffect & { type: "start" }, never>["action"];

export function formatActionTitle(action: ActionTitleKey): string {
  if (action === "validate") return "Validate";
  if (action === "presetValidate") return "Preset Validate";
  if (action === "build") return "Build";
  if (action === "presetInstall") return "Preset Install";
  return "Install";
}
