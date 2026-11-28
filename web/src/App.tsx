import { useEffect, useState } from "react";
import Setup from "./Setup";
import VisitView from "./VisitView";
import Login from "./Login";
import Report from "./Report";

type Me = { authenticated: boolean; required: boolean; clientId?: string; email?: string; name?: string };

export default function App() {
  const [visitId, setVisitId] = useState<string | null>(() => new URLSearchParams(location.search).get("visit"));
  const [me, setMe] = useState<Me | null>(null);

  const checkAuth = () =>
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then(setMe, () => setMe({ authenticated: true, required: false }));

  useEffect(() => {
    checkAuth();
  }, []);

  useEffect(() => {
    const url = new URL(location.href);
    if (visitId) url.searchParams.set("visit", visitId);
    else url.searchParams.delete("visit");
    history.replaceState(null, "", url);
  }, [visitId]);

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setVisitId(null);
    checkAuth();
  };

  const locked = me?.required && !me.authenticated;

  // The sign-in page is a full-screen layout with its own branding.
  if (me && locked) return <Login onDone={checkAuth} clientId={me.clientId ?? ""} />;
  // Planner report: a printable page of its own (?visit=<id>&report=1).
  if (me && visitId && new URLSearchParams(location.search).get("report") === "1") return <Report id={visitId} />;

  return (
    <div className="app">
      <header className="topbar">
        <button className="brand" onClick={() => setVisitId(null)}>
          <span className="logo">◆</span> ClearRoof
        </button>
        <span className="tagline">One visit is enough. · Site Visit Copilot for Reonic</span>
        {!locked && visitId && (
          <button className="btn ghost" onClick={() => setVisitId(null)}>
            + New visit
          </button>
        )}
        {me?.required && me.authenticated && (
          <>
            {me.email && <span className="who" title={me.email}>👤 {me.name ?? me.email}</span>}
            <button className="btn ghost" onClick={logout}>Sign out</button>
          </>
        )}
      </header>
      {!me ? (
        <div className="loading">Loading…</div>
      ) : locked ? (
        <Login onDone={checkAuth} clientId={me.clientId ?? ""} />
      ) : visitId ? (
        <VisitView id={visitId} />
      ) : (
        <Setup onCreated={setVisitId} />
      )}
    </div>
  );
}
