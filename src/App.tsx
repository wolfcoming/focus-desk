import { StickyWindow } from "./desktop/Sticky";
﻿import { CountdownWidget } from "./CountdownWidget";
import { Reminder } from "./Reminder";
import { AndroidApp } from "./android/App";
import { isAndroid } from "./android/platform";
import { CountdownProvider } from "./countdown";
import { DesktopApp } from "./desktop/App";
import { ToastHost } from "./widgets";

export default function App() {
  const view = new URLSearchParams(window.location.search).get("view");
  if (view === "sticky" && !isAndroid()) return <StickyWindow />;
  if (view === "reminder") return <Reminder />;
  if (view === "countdown") return <CountdownWidget />;
  return (
    <CountdownProvider>
      {isAndroid() ? <AndroidApp /> : <DesktopApp />}
      <ToastHost />
    </CountdownProvider>
  );
}
