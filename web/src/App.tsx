import { useEffect, useState } from "react";
import Setup from "./Setup";
import VisitView from "./VisitView";

export default function App() {
  const [visitId, setVisitId] = useState<string | null>(() => new URLSearchParams(location.search).get("visit"));

  useEffect(() => {
    const url = new URL(location.href);
    if (visitId) url.searchParams.set("visit", visitId);
    else url.searchParams.delete("visit");
    history.replaceState(null, "", url);
  }, [visitId]);

  return (
    <div className="app">
      <header className="topbar">
        <button className="brand" onClick={() => setVisitId(null)}>
          <span className="logo">◆</span> ClearRoof
        </button>
        <span className="tagline">One visit is enough. · Site Visit Copilot for Reonic</span>
        {visitId && (
          <button className="btn ghost" onClick={() => setVisitId(null)}>
            + New visit
          </button>
        )}
      </header>
      {visitId ? <VisitView id={visitId} /> : <Setup onCreated={setVisitId} />}
    </div>
  );
}
