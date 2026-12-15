import { useQuery } from "@tanstack/react-query";
import { authConfig } from "../services/auth";
import { queryClient } from "../app/queryClient";
import { T } from "../app/copy";
import "./dev-site-banner.css";

// A thin bar on the dev site (DEV_SITE var on the flowbase-dev
// Worker, read through /api/auth/config) so nobody mistakes it for production.
// It shows on the sign-in screen too; production never shows it.
export function DevSiteBanner() {
  const config = useQuery({ queryKey: ["auth-config"], queryFn: authConfig, staleTime: Infinity, retry: false }, queryClient);
  if (!config.data?.devSite) return null;
  return (
    <div className="dev-site-banner" role="note">
      <span><T id="app.dev-site-banner">Dev site, test data only</T></span>
    </div>
  );
}
