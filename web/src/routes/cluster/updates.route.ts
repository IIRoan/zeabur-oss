// Not a part of Zeabur OSS, see updates.tsx.
import { createRoute, lazyRouteComponent } from "@tanstack/react-router"
import { clusterQuery, nodesQuery, upgradesQuery } from "@/api/queries"
import { ensure, load } from "@/routes/load"
import { kairosQuery, updatesQuery } from "@/routes/cluster/updates-queries"
import { route as layout } from "@/routes/cluster/layout.route"

export const route = createRoute({
  getParentRoute: () => layout,
  path: "updates",
  loader: () =>
    load(
      ensure(clusterQuery),
      ensure(upgradesQuery),
      ensure(nodesQuery),
      ensure(updatesQuery),
      ensure(kairosQuery),
    ),
  component: lazyRouteComponent(() => import("@/routes/cluster/updates"), "UpdatesPage"),
})
