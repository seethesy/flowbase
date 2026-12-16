import { RouterProvider } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./queryClient";
import { DemoProvider } from "./store";
import { getRouter } from "./router";
import { AuthGate } from "./auth";
import { CopyProvider } from "./copy";
import { usePermissions } from "./permissions";
import { ConfirmHost } from "../components/shared/dialog";
import { DevSiteBanner } from "../components/DevSiteBanner";
import { useLayoutEffect } from "react";
import { entranceReady, plainPath } from "./entrance";
export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      {/* only on the dev site. */}
      <DevSiteBanner />
      <AuthGate>
        <Workspace />
      </AuthGate>
    </QueryClientProvider>
  );
}

function Workspace() {
  // Admin live text editing: saved wording for every screen.
  const permissions = usePermissions();
  // Print and offline pages render outside the app shell: no entrance.
  useLayoutEffect(() => {
    if (plainPath(getRouter().state.location.pathname)) entranceReady("plain");
  }, []);
  return (
    <CopyProvider canEdit={permissions.can("copy.edit")} canEditLayout={permissions.can("layout.edit")} userId={permissions.actor?.userId ?? null}>
      <DemoProvider><RouterProvider router={getRouter()} /></DemoProvider>
      {/* confirmDialog() questions. */}
      <ConfirmHost />
    </CopyProvider>
  );
}
