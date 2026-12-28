// Not a part of Zeabur OSS, see updates.tsx: the Kairos servers, and their next system.
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Button } from "@zeabur-oss/design-system/components/button"
import { Card, CardRow } from "@zeabur-oss/design-system/components/card"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@zeabur-oss/design-system/components/collapsible"
import { LoadingDots } from "@zeabur-oss/design-system/components/spinner"
import ArrowRightIcon from "~icons/ph/arrow-right"
import RefreshIcon from "~icons/ph/arrows-clockwise"
import CaretDownIcon from "~icons/ph/caret-down"
import PauseCircleIcon from "~icons/ph/pause-circle"
import PlayIcon from "~icons/ph/play"
import PlayCircleIcon from "~icons/ph/play-circle"

import { isStatus, type Schemas } from "@/api/client"
import { nodesQuery, projectQuery } from "@/api/queries"
import { GateTip, useGate } from "@/components/gate"
import { usePlanner } from "@/components/plan/planner"
import { Problem } from "@/components/problem"
import { Schedule } from "@/components/schedule"
import { StatusPill } from "@/components/status"
import { useT } from "@/i18n"
import { serviceLink } from "@/lib/place"
import type { Health } from "@/model/service"
import { Section } from "@/routes/cluster/section"
import {
  KAIROS,
  KAIROS_CHECK,
  kairosQuery,
  kairosRunQuery,
  nodesRunQuery,
} from "@/routes/cluster/updates-queries"
import {
  and,
  Badges,
  behindOn,
  count,
  Details,
  Kairos,
  Since,
  type Update,
  useIsOld,
  useLastRun,
  useResult,
} from "@/routes/cluster/updates-shared"
import { OutLink } from "@/routes/cluster/zeabur-version"
import { zoned } from "@/routes/service/task-runs"

type Node = Schemas.NodeView

export const isKairos = (node: Node) => node.osImage.startsWith("Kairos ")
/** Whether the job updates it. Until the job has said so, that is expected of every Kairos server. */
const isUpdated = (node: Node, kairos?: Kairos) =>
  kairos ? kairos.servers.includes(node.name) : isKairos(node)
const isOutdated = (node: Node, kairos: Kairos) =>
  isUpdated(node, kairos) && node.osImage !== `Kairos ${kairos.release}`
/** Why it doesn't have the next system, after a run has tried it. */
const failureOf = (node: Node, { failed, release }: Kairos) =>
  failed[node.name]?.release === release ? failed[node.name] : undefined
const bare = (version: string) => version.replace(/^v/, "")

interface Part {
  name: string
  version: string
  /** Its version in the next system, when that is another one. */
  next?: string
}

/** The parts of a server's system. The name of a Kairos system is `Kairos v4.9.3-hadron-v0.9.1-k3s-…`. */
function partsOf(node: Node, versions: Kairos["versions"] = {}): Part[] {
  const system = /^Kairos v([\d.]+)-hadron-v([\d.]+)/.exec(node.osImage)
  const parts = [
    ["Kairos", system?.[1]],
    ["Hadron", system?.[2]],
    ["Linux", /^[\d.]+/.exec(node.kernelVersion)?.[0]],
    ["K3s", bare(node.kubeletVersion)],
  ] as const
  return parts.flatMap(([name, version]) => {
    if (!version) return []
    const next = versions[name] && bare(versions[name])
    return [{ name, version, next: next && next !== version ? next : undefined }]
  })
}

const Versions = ({ parts }: { parts: Part[] }) => (
  <span className="flex flex-wrap gap-x-4 gap-y-0.5" translate="no">
    {parts.map(({ name, version, next }) => (
      <span key={name} className="inline-flex items-center gap-1.5">
        {name} {version}
        {next ? (
          <>
            <ArrowRightIcon aria-label="to" className="size-3" />
            <span className="text-main">{next}</span>
          </>
        ) : null}
      </span>
    ))}
  </span>
)

const sentence = ({ name, version, next }: Part) => `${name} ${version} to ${next}`

const AFTER_CHECK = [kairosQuery]
const AFTER_UPDATE = [nodesQuery, kairosQuery]

/** The jobs of the Kairos servers, and what they have written. */
function useKairos() {
  const project = useQuery({ ...projectQuery(KAIROS.project), refetchInterval: 30_000 })
  const run = useLastRun(KAIROS, AFTER_UPDATE)
  const status = useResult(run.running ? kairosRunQuery : kairosQuery, "status", Kairos)
  const isOld = useIsOld()
  const jobs = project.data?.services.filter((s) => s.kind === "CronJob") ?? []
  return {
    project,
    run,
    status,
    // the versions of an old result may not be the ones which the job installs
    kairos: status.result && !isOld(status.result.checkedAt) ? status.result : undefined,
    job: jobs.find((s) => s.name === KAIROS.job),
    canCheck: jobs.some((s) => s.name === KAIROS_CHECK.job),
  }
}

/** `updates` are those of the last check. Only servers with Kairos are updated from here. */
export function ServersSection({ updates }: { updates: Update[] }) {
  const state = useKairos()
  const { data, error, isLoadingError } = useQuery(state.run.running ? nodesRunQuery : nodesQuery)
  const { kairos, project } = state
  if (!data && !isLoadingError) return null
  const nodes = (data?.items ?? []).filter(isKairos)
  if (data && nodes.length === 0 && !state.job) return null
  return (
    <Section
      id="updates-servers"
      title="Kairos servers"
      count={data ? nodes.length : undefined}
      action={state.canCheck ? <CheckServers /> : null}
    >
      {isLoadingError ? <Problem error={error} /> : null}
      {project.isLoadingError && !isStatus(project.error, 404) ? (
        <Problem error={project.error} />
      ) : null}
      <Card variant="list">
        <KairosRows
          state={state}
          nodes={nodes}
          notes={updates.filter((u) => u.group === "servers")}
        />
        {nodes.map((node) => (
          <ServerRow
            key={node.name}
            node={node}
            kairos={kairos}
            running={state.run.running}
            pending={state.status.isPending || state.run.isPending}
            behind={behindOn(node.name, updates)}
          />
        ))}
        {kairos?.waiting.map((next) => (
          <CardRow key={next.name} label={`${next.name} ${next.version}`} description={next.reason}>
            <StatusPill health="idle">Waiting</StatusPill>
          </CardRow>
        ))}
      </Card>
    </Section>
  )
}

/** What a server gets, in one line. */
function previewOf(node: Node, kairos: Kairos) {
  const changed = partsOf(node, kairos.versions).filter((part) => part.next)
  const what = changed.map(sentence).join(", ") || "a new build of the same versions"
  return `${node.name}: ${what}${failureOf(node, kairos) ? " (failed the last time)" : ""}`
}

/** The automatic updates, and the next system when a server doesn't have it yet. */
function KairosRows({
  state: { job, kairos, run, status },
  nodes,
  notes,
}: {
  state: ReturnType<typeof useKairos>
  nodes: Node[]
  notes: Update[]
}) {
  const outdated = kairos ? nodes.filter((node) => isOutdated(node, kairos)) : []
  return (
    <>
      {job?.schedule ? (
        <AutomaticUpdates
          job={job}
          schedule={job.schedule}
          run={run}
          status={status}
          preview={kairos ? outdated.map((node) => previewOf(node, kairos)) : []}
        />
      ) : null}
      {kairos && outdated.length > 0 ? (
        <NextSystem
          kairos={kairos}
          servers={outdated}
          paused={!!job?.schedule?.suspended}
          running={run.running}
          notes={notes}
        />
      ) : null}
    </>
  )
}

function CheckServers() {
  const gate = useGate(KAIROS_CHECK.project, "changeServices")
  const planner = usePlanner(KAIROS_CHECK.project, undefined, true)
  const { running } = useLastRun(KAIROS_CHECK, AFTER_CHECK)
  return (
    <>
      <GateTip gate={gate}>
        <Button
          variant="outline"
          size="sm"
          disabled={!gate.open || running}
          onClick={() =>
            planner.plan({
              title: "Check for a new system",
              changes: [{ op: "runTask", cronJob: KAIROS_CHECK.job }],
              service: { kind: "CronJob", name: KAIROS_CHECK.job },
              notes: ["Shows what the Kairos servers would get next. It installs nothing."],
            })
          }
        >
          {running ? <LoadingDots /> : <RefreshIcon aria-hidden="true" />}
          {running ? "Checking" : "Check servers"}
        </Button>
      </GateTip>
      {planner.dialog}
    </>
  )
}

const STATES = {
  running: { health: "progress", text: "Updating" },
  paused: { health: "idle", text: "Paused" },
  failed: { health: "fail", text: "Last run failed" },
  on: { health: "ok", text: "On" },
} as const

type Status = Pick<ReturnType<typeof useKairos>["status"], "result" | "error">

/** The nightly job which updates the Kairos servers. */
function AutomaticUpdates({
  job,
  schedule,
  run,
  status,
  preview,
}: {
  job: Schemas.WorkloadSummary
  schedule: Schemas.TaskSchedule
  run: ReturnType<typeof useLastRun>
  status: Status
  preview: string[]
}) {
  const paused = !!schedule.suspended
  const { health, text } =
    STATES[run.running ? "running" : paused ? "paused" : run.failed ? "failed" : "on"]
  return (
    <CardRow
      label={
        <span className="flex flex-wrap items-center gap-2">
          Automatic updates for Kairos
          <StatusPill health={health} size="sm" dot={!run.running}>
            {run.running ? <LoadingDots /> : null}
            {text}
          </StatusPill>
        </span>
      }
      description={
        <>
          <Schedule cron={zoned(schedule.cron, schedule.timeZone)} />. Builds, tests and installs
          the next system, one server after the other.
          <LastResult status={status} running={run.running} />
        </>
      }
    >
      <KairosButtons
        log={serviceLink(KAIROS.project, job, { tab: "logs", pod: run.pod })}
        paused={paused}
        running={run.running}
        preview={preview}
      />
    </CardRow>
  )
}

/** When the job has looked for a new system, what it does now, and what went wrong. */
function LastResult({ status: { result, error }, running }: { status: Status; running: boolean }) {
  if (error && !isStatus(error, 404))
    return <span className="block text-fail-strong">Its last result can&apos;t be read.</span>
  if (!result) return null
  const { checkedAt, problem, progress } = result
  return (
    <>
      {" "}
      Last checked <Since iso={checkedAt} />.
      {running && progress?.server === null ? (
        <span className="block">Now: {progress.step}. No server changes yet.</span>
      ) : null}
      {problem && !running ? (
        <span className="block wrap-anywhere text-fail-strong">{problem.reason}</span>
      ) : null}
    </>
  )
}

function KairosButtons({
  log,
  paused,
  running,
  preview,
}: {
  log: ReturnType<typeof serviceLink>
  paused: boolean
  running: boolean
  preview: string[]
}) {
  const t = useT()
  const gate = useGate(KAIROS.project, "changeServices")
  const planner = usePlanner(KAIROS.project, undefined, true)
  const service = { kind: "CronJob", name: KAIROS.job } as const
  return (
    <>
      <span className="flex flex-wrap gap-2">
        <Button variant="ghost" size="sm" nativeButton={false} render={<Link {...log} />}>
          Log
        </Button>
        <GateTip gate={gate}>
          <Button
            variant="outline"
            size="sm"
            disabled={!gate.open}
            onClick={() =>
              planner.plan({
                title: paused ? "Turn on automatic updates" : "Pause automatic updates",
                changes: [{ op: "editTask", cronJob: KAIROS.job, paused: !paused }],
                service,
              })
            }
          >
            {paused ? (
              <PlayCircleIcon aria-hidden="true" />
            ) : (
              <PauseCircleIcon aria-hidden="true" />
            )}
            {t(paused ? "action.resume" : "action.pause")}
          </Button>
        </GateTip>
        <GateTip gate={gate}>
          <Button
            variant="outline"
            size="sm"
            disabled={!gate.open || running}
            onClick={() =>
              planner.plan({
                title: "Update the Kairos servers now",
                changes: [{ op: "runTask", cronJob: KAIROS.job }],
                service,
                notes: [
                  ...preview,
                  "One server after the other: its apps move away, then it restarts.",
                ],
              })
            }
          >
            <PlayIcon aria-hidden="true" />
            Update now
          </Button>
        </GateTip>
      </span>
      {planner.dialog}
    </>
  )
}

function whenOf(kairos: Kairos, servers: Node[], paused: boolean, running: boolean) {
  const how = kairos.built ? "installs it" : "builds, tests and installs it"
  if (running) return `This run ${how}.`
  if (servers.every((node) => failureOf(node, kairos))) return "The last update to it failed."
  return paused
    ? "Automatic updates are paused: click Update now to install it."
    : `The next run ${how}.`
}

/** What the outdated servers get, before they get it. */
function NextSystem({
  kairos,
  servers,
  paused,
  running,
  notes,
}: {
  kairos: Kairos
  servers: Node[]
  paused: boolean
  running: boolean
  notes: Update[]
}) {
  const { versions } = kairos
  // a result of the other job can be about an earlier system
  const known = notes.filter((u) => bare(versions[u.name] ?? "") === u.latest)
  const linux = versions.Linux
  const all = {
    security: known.flatMap((u) => u.security),
    breaking: known.flatMap((u) => u.breaking),
  }
  return (
    <Collapsible>
      <CollapsibleTrigger variant="row">
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            Next system
            {known[0] ? <Badges update={{ ...known[0], ...all }} /> : null}
          </span>
          <span className="type-meta font-normal text-pretty text-secondary">
            For {servers.map((node) => node.name).join(", ")}.{" "}
            {whenOf(kairos, servers, paused, running)}
          </span>
        </span>
        <CaretDownIcon aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="flex flex-col gap-6 border-t border-v2-border bg-v2-surface-hover px-5 py-5">
          {known.map((update) => (
            <div key={update.name} className="flex flex-col gap-3">
              <div className="type-body font-medium text-main">
                <Versions
                  parts={[{ name: update.name, version: update.current, next: update.latest }]}
                />
              </div>
              <Details update={update} />
            </div>
          ))}
          {known.length === 0 ? (
            <p className="type-body text-secondary">
              There are no release notes for it here yet. The daily check of all versions reads
              them.
            </p>
          ) : null}
          {linux ? (
            <p className="type-meta">
              <OutLink
                href={`https://cdn.kernel.org/pub/linux/kernel/v${linux.split(".")[0]}.x/ChangeLog-${linux}`}
              >
                {`Changes in Linux ${linux}`}
              </OutLink>
            </p>
          ) : null}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

const state = (health: Health, text: string, why?: string) => ({ health, text, why })

/** How a server stands towards the next system, and why. `step` is what a run does with it now. */
function stateOf(node: Node, kairos?: Kairos, step?: string) {
  if (step) return state("progress", "Updating", `Now: ${step}.`)
  if (node.issues.some((issue) => issue.kind === "notReady"))
    return state(
      "fail",
      "Not reachable",
      "Its provider may have an outage, or it may be waiting for its password after a restart.",
    )
  if (!isUpdated(node, kairos)) return state("idle", "No automatic updates")
  return kairos ? updateOf(node, kairos) : state("idle", "Not checked")
}

function updateOf(node: Node, kairos: Kairos) {
  if (node.osImage === `Kairos ${kairos.release}`) return state("ok", "Up to date")
  const failure = failureOf(node, kairos)
  if (failure) return state("fail", "Update failed", failure.reason)
  return node.cordoned
    ? state("warn", "Update blocked", "It is taken out of use, which stops the updates here.")
    : state("progress", "Update ready")
}

const stepOf = (node: Node, kairos?: Kairos) =>
  kairos?.progress?.server === node.name ? kairos.progress.step : undefined

/** The pill of a server: the state of its system first, then what else is older on it. */
function pillOf(own: ReturnType<typeof state>, behind: Update[]) {
  if (behind.length === 0 || (own.health !== "ok" && own.health !== "idle")) return own
  const security = behind.some((u) => u.security.length > 0)
  return state(security ? "fail" : "progress", count(behind.length, "update"))
}

function ServerRow({
  node,
  kairos,
  running,
  pending,
  behind,
}: {
  node: Node
  kairos?: Kairos
  running: boolean
  pending: boolean
  /** The other parts which are older on it than they could be. */
  behind: Update[]
}) {
  const step = running ? stepOf(node, kairos) : undefined
  const { health, text, why } = pillOf(stateOf(node, kairos, step), behind)
  const parts = partsOf(node, kairos && isOutdated(node, kairos) ? kairos.versions : undefined)
  return (
    <CardRow
      label={<span translate="no">{node.name}</span>}
      description={
        <>
          <Versions parts={parts} />
          {behind.length > 0 ? (
            <span className="block text-pretty" translate="no">
              Needs {and(behind.map((u) => `${u.name} ${u.latest}`))}.
            </span>
          ) : null}
          {why ? <span className="block text-pretty wrap-anywhere">{why}</span> : null}
        </>
      }
    >
      {pending ? null : (
        <StatusPill health={health} dot={!step}>
          {step ? <LoadingDots /> : null}
          {text}
        </StatusPill>
      )}
    </CardRow>
  )
}
