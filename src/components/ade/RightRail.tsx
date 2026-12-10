import { type ReactNode } from "react";
import { PanelRightOpen, PanelBottomOpen } from "lucide-react";
import { RIGHT_PANE_TABS, type RightPaneTab } from "@/components/ade/rightPaneTabs";
import { type RightTab } from "@/lib/ade/navigation";
import { type RightDock, type ComputerTone } from "@/components/ade/rightPaneTypes";

export function RightRail(props: {
  orientation: "vertical" | "horizontal";
  tab: RightTab;
  /** Tabs this route can fill; defaults to the full set. */
  tabs?: ReadonlyArray<RightPaneTab>;
  computerTone: ComputerTone;
  onSelect: (tab: RightTab) => void;
  onExpand: () => void;
  dock: RightDock;
}): ReactNode {
  const {
    orientation,
    tab,
    tabs = RIGHT_PANE_TABS,
    computerTone,
    onSelect,
    onExpand,
    dock,
  } = props;

  const isVertical = orientation === "vertical";
  const isSideDock = dock === "side";

  const ExpandIcon = isSideDock ? PanelRightOpen : PanelBottomOpen;

  const computerDotColorMap: Record<ComputerTone, string> = {
    idle: "bg-muted-foreground/60",
    busy: "bg-primary animate-pulse-soft",
    live: "bg-teal",
    error: "bg-danger",
  };

  const computerDotColor = computerDotColorMap[computerTone];

  const containerClass = isVertical
    ? "flex h-full w-full flex-col items-center gap-1 bg-surface py-2"
    : "flex h-full w-full items-center gap-1 bg-surface px-2";

  const dividerClass = isVertical ? "h-px w-5 bg-border" : "h-5 w-px bg-border";

  return (
    <div className={containerClass}>
      <button
        type="button"
        aria-label="Show right panel"
        title="Show right panel (Ctrl+/)"
        onClick={onExpand}
        className="grid size-7 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/[0.04] hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
      >
        <ExpandIcon className="size-4" strokeWidth={1.5} aria-hidden />
      </button>

      <div className={dividerClass} />

      <div className={isVertical ? "flex flex-col items-center gap-1" : "flex items-center gap-1"}>
        {tabs.map(({ id, label, Icon }) => {
          const isActive = tab === id;
          const isComputer = id === "computer";

          return (
            <div key={id} className="relative">
              <button
                type="button"
                aria-label={label}
                title={label}
                onClick={() => onSelect(id)}
                className={`grid size-7 place-items-center rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
                  isActive
                    ? "bg-foreground/[0.06] text-foreground"
                    : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground"
                }`}
              >
                <Icon className="size-4" strokeWidth={1.5} aria-hidden />
              </button>

              {isComputer && (
                <>
                  <div
                    className={`absolute top-0.5 right-0.5 size-1.5 rounded-full ${computerDotColor}`}
                    aria-hidden
                  />
                  <span className="sr-only">browser {computerTone}</span>
                </>
              )}
            </div>
          );
        })}
      </div>

      {!isVertical && (
        <div className="ml-auto flex items-center">
          <span className="text-xs text-muted-foreground whitespace-nowrap">
            {tabs.find((t) => t.id === tab)?.label}
          </span>
        </div>
      )}
    </div>
  );
}
