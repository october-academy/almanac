// SPDX-License-Identifier: MIT
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { AppShell, type View } from "./components/AppShell";
import { Login } from "./components/Login";
import { Spinner } from "./components/ui";
import { AnalyticsPage } from "./pages/AnalyticsPage";
import { ConversionsPage } from "./pages/ConversionsPage";
import { LinksPage } from "./pages/LinksPage";

type Auth = "checking" | "in" | "out";

export function App(): React.JSX.Element {
  const [view, setView] = useState<View>("links");
  const [auth, setAuth] = useState<Auth>("checking");

  const probe = useCallback(() => {
    setAuth("checking");
    api
      .ping()
      .then(() => setAuth("in"))
      .catch(() => setAuth("out"));
  }, []);

  useEffect(probe, [probe]);

  if (auth === "checking") return <Spinner />;
  if (auth === "out") return <Login onSuccess={() => setAuth("in")} />;

  return (
    <AppShell view={view} onNavigate={setView}>
      {view === "links" && <LinksPage />}
      {view === "analytics" && <AnalyticsPage />}
      {view === "conversions" && <ConversionsPage />}
    </AppShell>
  );
}
