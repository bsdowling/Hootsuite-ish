import { useState } from "react";
import { ComposePage } from "./ComposePage";
import { HomePage } from "./HomePage";

type View = "home" | "compose";

export function App() {
  const [view, setView] = useState<View>("compose");

  return (
    <div className="shell">
      <header className="hero">
        <p className="eyebrow">Local publisher</p>
        <h1>Hootsuite-ish</h1>
        <p className="lede">
          Compose once, publish or schedule to your connected accounts — all on this machine.
        </p>
        <nav className="nav" aria-label="Primary">
          <button
            type="button"
            className={view === "compose" ? "nav-link active" : "nav-link"}
            onClick={() => setView("compose")}
          >
            Compose
          </button>
          <button
            type="button"
            className={view === "home" ? "nav-link active" : "nav-link"}
            onClick={() => setView("home")}
          >
            Status
          </button>
        </nav>
      </header>

      {view === "compose" ? <ComposePage /> : <HomePage />}
    </div>
  );
}
