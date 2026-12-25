import { useCallback } from "react";
import { useNavigate as useRouterNavigate, type NavigateOptions, type To } from "react-router-dom";

export type Navigate = (to: To | number, options?: NavigateOptions) => void;

// The app's navigate. The router's own returns a promise that settles when
// the new page is on screen. No caller waits for that, and it never fails:
// what goes wrong while a page opens is shown by the router's error screen.
// So the promise is dropped here, once, instead of at every call.
export function useNavigate(): Navigate {
  const navigate = useRouterNavigate();
  return useCallback((to, options) => {
    if (typeof to === "number") void navigate(to);
    else if (options === undefined) void navigate(to);
    else void navigate(to, options);
  }, [navigate]);
}
