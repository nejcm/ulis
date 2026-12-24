import { sanitizeConsentText } from "../../utils/redact.js";
import { formatFlow, formatPresetSourceMode, formatPresets, planSource } from "../selectors.js";
import { PRESET_INSTALL_REVIEW_BACK_ROW, PRESET_INSTALL_REVIEW_START_ROW, type TuiState } from "../state-model.js";
import { displayWidth, field, formatPlatforms, middleElide, notice, option, pane } from "./primitives.js";
import { MIN_COLUMNS, REVIEW_CONTROLS, REVIEW_MOUSE_CONTROL, type ScreenView, type ViewRow } from "./types.js";

function remoteCommandRows(state: TuiState): ViewRow[] {
  if (!isRemoteReview(state)) return [];
  if (state.remoteCommands.length === 0) {
    return [
      {
        kind: "text",
        text: "Nothing here was recognised as executable - which is not a guarantee.",
        tone: "warn",
      },
      {
        kind: "text",
        text: `  Its files will still be installed for: ${formatPlatforms(state.platforms)}.`,
        tone: "muted",
        // A consent row without a command: an empty-plan remote install must still be acknowledged.
        consent: "command",
      },
    ];
  }
  return [
    {
      kind: "text",
      text: "The remote entries below run during install, run later inside your agent, or widen what it may run without asking.",
      tone: "warn",
    },
    ...state.remoteCommands.map((command): ViewRow => ({
      kind: "text",
      text: `  ${sanitizeConsentText(command)}`,
      tone: "muted",
      consent: "command",
    })),
  ];
}

function remoteWarningRows(state: TuiState, columns: number): ViewRow[] {
  if (!isRemoteReview(state)) return [];
  const source = formatRemoteSource(sanitizeConsentText(state.remoteCommandSource), columns);
  const count = state.remoteCommands.length;
  return [
    {
      kind: "text",
      text:
        count === 0
          ? "REMOTE: source files WILL be installed"
          : `REMOTE: ${count} ${count === 1 ? "entry" : "entries"} WILL apply`,
      tone: "error",
      consent: "warning",
    },
    { kind: "text", text: `@ ${source}`, tone: "error", consent: "warning" },
  ];
}

// Keyed on the source: an empty command list is a plan nobody recognised, not a local install.
function isRemoteReview(state: TuiState): boolean {
  return state.remoteCommandSource !== "" || state.remoteCommands.length > 0;
}

function formatRemoteSource(value: string, columns: number): string {
  const protocol = /^[a-z][a-z0-9+.-]*:\/\//iu.exec(value)?.[0];
  const source = protocol
    ? value.slice(protocol.length).replace(/^[^/@]+@/u, "")
    : value.replace(/^(?:[^@/:]+@)?([^/:]+):/u, "$1/");
  const slash = source.indexOf("/");
  const sourceColumns = Math.max(1, columns - 7);
  if (slash < 0) return middleElide(source, sourceColumns);
  if (displayWidth(source) <= sourceColumns) return source;
  const host = source.slice(0, slash);
  const path = source.slice(slash);
  const hostWidth = displayWidth(host);
  if (hostWidth >= sourceColumns) return middleElide(host, sourceColumns);
  return `${host}${middleElide(path, sourceColumns - hostWidth)}`;
}

function formatInstallCommand(state: TuiState, cwd?: string, userHome?: string): string {
  const plan = planSource(state, cwd, userHome);
  // Redacted, so a copied command may need its credentials re-added - better than showing them.
  const args = [
    "ulis",
    "install",
    "--source",
    sanitizeConsentText(plan.sourceDir),
    "--target",
    state.platforms.join(","),
    "--yes",
  ];
  if (state.destinationMode === "global") args.push("--global");
  if (state.selectedPresetNames.length > 0)
    args.push("--preset", sanitizeConsentText(state.selectedPresetNames.join(",")));
  if (!state.rebuild) args.push("--skip-rebuild");
  if (state.backup) args.push("--backup");
  if (!state.prune) args.push("--no-prune");
  if (state.skipExternalSkills) args.push("--skip-external-skills");
  return args.map(quoteCommandArg).join(" ");
}

function quoteCommandArg(value: string): string {
  return /\s/u.test(value) ? `"${value.replaceAll('"', '\\"')}"` : value;
}

export function installReviewView(state: TuiState, cwd?: string, userHome?: string, columns = MIN_COLUMNS): ScreenView {
  const plan = planSource(state, cwd, userHome);
  const command = formatInstallCommand(state, cwd, userHome);
  const reviewRows: ViewRow[] = [
    field("Source", sanitizeConsentText(plan.sourceDir)),
    field("Destination", plan.destBase),
    field("Platforms", formatPlatforms(state.platforms)),
    field("Presets", sanitizeConsentText(formatPresets(state))),
    field(
      "Prune",
      state.prune
        ? "Removes stale agents, skills, rules, commands, instructions and MCP servers"
        : "Off; stale entries become unmanaged",
    ),
    { kind: "blank" },
    { kind: "text", text: `Command: ${command}`, tone: "muted", copy: command },
    { kind: "blank" },
    ...remoteCommandRows(state),
  ];
  const actionRows: ViewRow[] = [
    ...remoteWarningRows(state, columns),
    option(state, 0, "Start install"),
    option(state, 1, "Back to plan"),
  ];

  return {
    title: "Review install",
    subtitle: "Confirm install settings before anything is written.",
    breadcrumbs: ["Start", formatFlow(state.flow), "Plan", "Review install"],
    panes: [pane("review", "Install plan", reviewRows), pane("review-actions", "Actions", actionRows, 0)],
    notice: notice(state, "Nothing is written until you start the install."),
    controls: [...REVIEW_CONTROLS, REVIEW_MOUSE_CONTROL],
  };
}

export function presetInstallReviewView(
  state: TuiState,
  cwd?: string,
  userHome?: string,
  columns = MIN_COLUMNS,
): ScreenView {
  const plan = planSource(state, cwd, userHome);
  const reviewRows: ViewRow[] = [
    field(
      "Preset location",
      sanitizeConsentText(formatPresetSourceMode(state.presetSourceMode, state.customPresetSource)),
    ),
    field("Destination", plan.destBase),
    field("Platforms", formatPlatforms(state.platforms)),
    field("Presets", sanitizeConsentText(formatPresets(state))),
    field(
      "Prune",
      state.prune
        ? "Removes stale agents, skills, rules, commands, instructions and MCP servers"
        : "Off; stale entries become unmanaged",
    ),
    { kind: "blank" },
    { kind: "text", text: "Action: install the selected preset directories resolved by the TUI.", tone: "muted" },
    { kind: "blank" },
    ...remoteCommandRows(state),
  ];
  const actionRows: ViewRow[] = [
    option(state, 0, "Backup existing configs before install", { checked: state.backup }),
    option(state, 1, "Prune stale ULIS-installed entries", { checked: state.prune }),
    option(state, 2, "Run preset extensions", { checked: state.presetInstallExtensions }),
    ...(state.presetSourceMode === "custom" && state.presetInstallExtensions
      ? [
          {
            kind: "text" as const,
            text: "Warning: extensions.yaml in this custom directory may run npx or bunx commands.",
            tone: "warn" as const,
          },
        ]
      : []),
    { kind: "blank" },
    ...remoteWarningRows(state, columns),
    option(state, PRESET_INSTALL_REVIEW_START_ROW, "Start preset install"),
    option(state, PRESET_INSTALL_REVIEW_BACK_ROW, "Back to presets"),
  ];

  return {
    title: "Review preset install",
    subtitle: "Confirm preset install settings before anything is written.",
    breadcrumbs: ["Start", formatFlow(state.flow), "Plan", "Review preset install"],
    panes: [pane("review", "Preset install plan", reviewRows), pane("review-actions", "Actions", actionRows, 0)],
    notice: notice(state, "Preset install ignores the current source."),
    controls: [...REVIEW_CONTROLS, "x/space: toggle", REVIEW_MOUSE_CONTROL],
  };
}
