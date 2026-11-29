import { useEffect, useState } from "react";
import Setup from "./Setup";
import VisitView from "./VisitView";
import Login from "./Login";
import Report from "./Report";
import Logo from "./Logo";

type Me = { authenticated: boolean; required: boolean; clientId?: string; email?: string; name?: string };

export default function App() {
  const [visitId, setVisitIdRaw] = useState<string | null>(() => new URLSearchParams(location.search).get("visit"));
  // Without a visit open: the list of visits, or the "new visit" form (?new=1).
  // Without a visit open: Home (default), the list of visits (?visits=1), or the new-visit form (?new=1).
  const pageFrom = (q: URLSearchParams): "home" | "visits" | "new" => (q.get("new") === "1" ? "new" : q.get("visits") === "1" ? "visits" : "home");
  const [page, setPage] = useState<"home" | "visits" | "new">(() => pageFrom(new URLSearchParams(location.search)));
  const setVisitId = (id: string | null) => setVisitIdRaw(id);
  const goHome = () => (setVisitIdRaw(null), setPage("home"));
  const goVisits = () => (setVisitIdRaw(null), setPage("visits"));
  const goNew = () => (setVisitIdRaw(null), setPage("new"));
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
    if (!visitId && page === "new") url.searchParams.set("new", "1");
    else url.searchParams.delete("new");
    if (!visitId && page === "visits") url.searchParams.set("visits", "1");
    else url.searchParams.delete("visits");
    if (url.href !== location.href) history.pushState(null, "", url);
  }, [visitId, page]);

  // Browser back/forward between visits, the list and the form.
  useEffect(() => {
    const onPop = () => {
      const q = new URLSearchParams(location.search);
      setVisitIdRaw(q.get("visit"));
      setPage(pageFrom(q));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    goHome();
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
        <button className="brand" onClick={goHome}>
          <Logo className="logo" size={28} /> ClearRoof
        </button>
        <span className="tagline">One visit is enough. · Site Visit Copilot for Reonic</span>
        {me && !locked && (
          <nav className="topnav" aria-label="Main">
            <button className={"btn ghost" + (!visitId && page === "home" ? " on" : "")} onClick={goHome}>
              Home
            </button>
            <button className={"btn ghost" + (!visitId && page === "visits" ? " on" : "")} onClick={goVisits}>
              All visits
            </button>
            <button className={"btn ghost" + (!visitId && page === "new" ? " on" : "")} onClick={goNew}>
              + New visit
            </button>
          </nav>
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
        <Setup key={page} mode={page} onCreated={setVisitId} onNew={goNew} onVisits={goVisits} />
      )}
    </div>
  );
}
