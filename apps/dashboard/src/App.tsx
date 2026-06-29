// SPDX-License-Identifier: MIT
import { useState } from "react";
import { AppShell, type View } from "./components/AppShell";
import { AnalyticsPage } from "./pages/AnalyticsPage";
import { ConversionsPage } from "./pages/ConversionsPage";
import { LinksPage } from "./pages/LinksPage";

export function App(): React.JSX.Element {
  const [view, setView] = useState<View>("links");
  return (
    <AppShell view={view} onNavigate={setView}>
      {view === "links" && <LinksPage />}
      {view === "analytics" && <AnalyticsPage />}
      {view === "conversions" && <ConversionsPage />}
    </AppShell>
  );
}
