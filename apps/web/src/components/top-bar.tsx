// Top bar: the app name and the three buttons that are always available (Summon, Review with its due count, Project).
import { Ghost } from "./halloween.js";
import { Button } from "./ui/button.js";

/** The screens of the app. Map, quiz and results are reached through a run. */
export type Screen = "summon" | "map" | "quiz" | "results" | "review" | "project";

interface TopBarProps {
  screen: Screen;
  dueCount: number;
  onGo: (screen: "summon" | "review" | "project") => void;
}

export function TopBar({ screen, dueCount, onGo }: TopBarProps) {
  const inRun = screen === "summon" || screen === "map" || screen === "quiz" || screen === "results";
  return (
    <header className="border-b border-witch/25 bg-surface/80 shadow-[0_1px_18px_rgb(255_138_61/0.1)] backdrop-blur-sm">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div className="flex items-center gap-2">
          <Ghost className="bob glow-purple size-7" />
          <p className="logo-text text-lg font-bold">Seance</p>
        </div>
        <nav aria-label="Main" className="flex gap-1">
          <Button variant="ghost" aria-current={inRun ? "page" : undefined} onClick={() => onGo("summon")}>
            Summon
          </Button>
          <Button variant="ghost" aria-current={screen === "review" ? "page" : undefined} onClick={() => onGo("review")}>
            Review ({dueCount})
          </Button>
          <Button variant="ghost" aria-current={screen === "project" ? "page" : undefined} onClick={() => onGo("project")}>
            Project
          </Button>
        </nav>
      </div>
    </header>
  );
}
