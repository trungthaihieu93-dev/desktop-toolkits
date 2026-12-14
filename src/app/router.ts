// Hash routing: `#/` is the catalogue, `#/tools/<id>` a tool. Real links mean navigation works
// with the keyboard and screen readers without extra code.
import { useEffect, useState } from "react";

export type Route = { kind: "catalogue" } | { kind: "tool"; toolId: string };

export function parseHash(hash: string): Route {
  const match = /^#\/tools\/([a-z0-9-]+)$/.exec(hash);
  return match ? { kind: "tool", toolId: match[1] } : { kind: "catalogue" };
}

export function hrefFor(route: Route): string {
  return route.kind === "tool" ? `#/tools/${route.toolId}` : "#/";
}

export function useHashRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}
