// Not a part of Zeabur OSS, see updates.tsx.
import { nodesQuery, objectQuery } from "@/api/queries"

export const CHECK = { project: "zeabur-ops", job: "zeabur-updates" }
/** Installs the next system on the Kairos servers. */
export const KAIROS = { project: "kairos-update", job: "kairos-update" }
/** Only looks for it. */
export const KAIROS_CHECK = { project: KAIROS.project, job: "kairos-check" }

/** A ConfigMap of a job. After a failed read it isn't polled: each try would show as loading. */
const written = (project: string, name: string) => ({
  ...objectQuery(project, { group: "", version: "v1", resource: "configmaps", name }),
  refetchInterval: (query: { state: { data?: unknown } }) => (query.state.data ? 30_000 : false),
})
export const updatesQuery = written(CHECK.project, CHECK.job)
/** The package updates of the Ubuntu and Debian servers. */
export const systemsQuery = written(CHECK.project, "zeabur-servers")
export const kairosQuery = written(KAIROS.project, "status")
/** While the job runs, for its steps, and for a server which restarts. */
export const kairosRunQuery = { ...kairosQuery, refetchInterval: 3_000 }
export const nodesRunQuery = { ...nodesQuery, refetchInterval: 3_000 }
