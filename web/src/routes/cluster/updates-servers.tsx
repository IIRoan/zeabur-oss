// Not a part of Zeabur OSS, see updates.tsx: the servers, and the next system of those with Kairos.
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Badge } from "@zeabur-oss/design-system/components/badge"
import { Button } from "@zeabur-oss/design-system/components/button"
import { Card, CardRow } from "@zeabur-oss/design-system/components/card"
import { Checkbox } from "@zeabur-oss/design-system/components/checkbox"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@zeabur-oss/design-system/components/collapsible"
import ArrowRightIcon from "~icons/ph/arrow-right"
import RefreshIcon from "~icons/ph/arrows-clockwise"
import CaretDownIcon from "~icons/ph/caret-down"
import PauseCircleIcon from "~icons/ph/pause-circle"
import PlayIcon from "~icons/ph/play"
import PlayCircleIcon from "~icons/ph/play-circle"
import { type ReactNode, useState } from "react"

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
  systemsQuery,
} from "@/routes/cluster/updates-queries"
import {
  and,
  Badges,
  behindOn,
  type Choice,
  count,
  Details,
  isDue,
  Kairos,
  Since,
  type System,
  systemKey,
  Systems,
  systemText,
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

/** The Ubuntu and Debian servers whose packages can go into the prompt. */
export function useSystemUpdates() {
  const { result } = useResult(systemsQuery, null, Systems)
  const { data } = useQuery(nodesQuery)
  return (data?.items ?? []).flatMap((node) => {
    const system = result?.[node.name]
    return system && isDue(system) ? [{ name: node.name, system }] : []
  })
}

/** What is older on a server than it could be, besides its next system. */
interface Todo {
  parts: Update[]
  system?: System
}

/** `updates` are those of the last check, `choice` is what goes into the prompt. */
export function ServersSection({ updates, choice }: { updates: Update[]; choice: Choice }) {
  const state = useKairos()
  const systems = useResult(systemsQuery, null, Systems)
  const { data, error, isLoadingError } = useQuery(state.run.running ? nodesRunQuery : nodesQuery)
  const { kairos, project } = state
  if (!data && !isLoadingError) return null
  const nodes = [...(data?.items ?? [])].sort((a, b) => Number(isKairos(b)) - Number(isKairos(a)))
  return (
    <Section
      id="updates-servers"
      title="Servers"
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
        <SystemsProblem error={systems.error} />
        {nodes.map((node) => (
          <ServerRow
            key={node.name}
            node={node}
            kairos={kairos}
            running={state.run.running}
            pending={state.status.isPending || state.run.isPending}
            todo={{ parts: behindOn(node.name, updates), system: systems.result?.[node.name] }}
            choice={choice}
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

/** No result of the packages is no news, but a broken one is. */
const SystemsProblem = ({ error }: { error: Error | null }) =>
  error && !isStatus(error, 403) && !isStatus(error, 404) ? (
    <CardRow
      label="System packages"
      description="Their last result can't be read. The check runs again tomorrow."
    />
  ) : null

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
          <RefreshIcon aria-hidden="true" />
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
          <StatusPill health={health} size="sm">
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
      isKairos(node)
        ? "Its provider may have an outage, or it may be waiting for its password after a restart."
        : undefined,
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

/** The pill of a server: the state of its automatic updates first, then what else is older on it. */
function pillOf(node: Node, kairos: Kairos | undefined, own: ReturnType<typeof state>, todo: Todo) {
  if (own.health !== "ok" && own.health !== "idle") return own
  const { n, security } = sizeOf(todo)
  if (n > 0) return state(security ? "fail" : "progress", count(n, "update"))
  if (todo.system?.restart) return state("warn", "Restart needed")
  return todo.system && !isUpdated(node, kairos) ? state("ok", "Up to date") : own
}

const sizeOf = ({ parts, system }: Todo) => {
  const packages = system?.packages ?? []
  return {
    n: parts.length + packages.length,
    security: parts.some((u) => u.security.length > 0) || packages.some((p) => p.security),
  }
}

/** Whether its row opens. */
const hasMore = ({ parts, system }: Todo) =>
  parts.length > 0 || (!!system && (isDue(system) || !!system.problem))

function ServerRow({
  node,
  kairos,
  running,
  pending,
  todo,
  choice,
}: {
  node: Node
  kairos?: Kairos
  running: boolean
  pending: boolean
  todo: Todo
  choice: Choice
}) {
  const own = stateOf(node, kairos, running ? stepOf(node, kairos) : undefined)
  const { health, text, why } = pillOf(node, kairos, own, todo)
  const parts = partsOf(node, kairos && isOutdated(node, kairos) ? kairos.versions : undefined)
  const pill = pending ? null : <StatusPill health={health}>{text}</StatusPill>
  const description = (
    <>
      {isKairos(node) ? null : <span translate="no">{node.osImage}</span>}
      <Versions parts={parts} />
      <TodoLine todo={todo} />
      {why ? <span className="block text-pretty wrap-anywhere">{why}</span> : null}
    </>
  )
  return hasMore(todo) ? (
    <OpenRow name={node.name} description={description} pill={pill} todo={todo} choice={choice} />
  ) : (
    <CardRow label={<span translate="no">{node.name}</span>} description={description}>
      {pill}
    </CardRow>
  )
}

/** What is older on it, in a line or two. */
const TodoLine = ({ todo: { parts, system } }: { todo: Todo }) => (
  <>
    {parts.length > 0 ? (
      <span className="block text-pretty" translate="no">
        Needs {and(parts.map((u) => `${u.name} ${u.latest}`))}.
      </span>
    ) : null}
    {system && isDue(system) ? (
      <span className="block text-pretty">System packages: {systemText(system)}.</span>
    ) : null}
    {system?.problem ? (
      <span className="block text-pretty wrap-anywhere text-fail-strong">{system.problem}</span>
    ) : null}
  </>
)

/** A server with more to show, and with packages which can go into the prompt. */
function OpenRow({
  name,
  description,
  pill,
  todo,
  choice,
}: {
  name: string
  description: ReactNode
  pill: ReactNode
  todo: Todo
  choice: Choice
}) {
  const { system } = todo
  const key = system && isDue(system) ? systemKey(name, system) : undefined
  return (
    <Collapsible>
      <div
        className={`flex items-center gap-1 transition-colors hover:bg-v2-surface-hover ${key ? "pl-5" : ""}`}
      >
        {key ? (
          <Checkbox
            checked={choice.is(key, true)}
            onCheckedChange={(on) => choice.set(key, on)}
            aria-label={`Add the system packages of ${name} to the prompt`}
          />
        ) : null}
        <CollapsibleTrigger variant="row" className="min-w-0 flex-1">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span translate="no">{name}</span>
            <span className="type-body font-normal text-secondary">{description}</span>
          </span>
          <span className="shrink-0">{pill}</span>
          <CaretDownIcon aria-hidden="true" />
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent>
        <div className="flex flex-col gap-5 border-t border-v2-border bg-v2-surface-hover px-5 py-5 sm:pl-14">
          {todo.parts.length > 0 ? (
            <div className="flex flex-col gap-2.5">
              <h3 className="type-body font-medium text-main">Older here</h3>
              <ul className="flex flex-col gap-1.5 type-body text-secondary">
                {todo.parts.map((u) => (
                  <li key={u.name}>
                    <Versions parts={[{ name: u.name, version: u.current, next: u.latest }]} />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {system ? <Packages system={system} /> : null}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

const PACKAGES_SHOWN = 8

/** The packages of a server which have an update, those with a security fix first. */
function Packages({ system: { packages, restart, kernel, checkedAt } }: { system: System }) {
  const [all, setAll] = useState(false)
  const sorted = [...packages].sort((a, b) => Number(b.security) - Number(a.security))
  return (
    <div className="flex flex-col gap-2.5">
      <h3 className="type-body font-medium text-main">System packages</h3>
      <p className="type-meta text-pretty text-secondary">
        Checked <Since iso={checkedAt} />.{restart ? <Restart kernel={kernel} /> : null}
      </p>
      <ul className="flex flex-col gap-1.5">
        {(all ? sorted : sorted.slice(0, PACKAGES_SHOWN)).map((p) => (
          <li key={p.name} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 type-body">
            <span className="text-main" translate="no">
              {p.name}
            </span>
            <span
              className="flex flex-wrap items-center gap-1.5 type-mono wrap-anywhere text-secondary"
              translate="no"
            >
              {p.current || "new"}
              <ArrowRightIcon aria-label="to" className="size-3" />
              <span className="text-main">{p.latest}</span>
            </span>
            {p.security ? <Badge variant="fail">Security fix</Badge> : null}
          </li>
        ))}
      </ul>
      {packages.length > PACKAGES_SHOWN ? (
        <div>
          <Button variant="ghost" size="xs" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show less" : `Show ${packages.length - PACKAGES_SHOWN} more`}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

const Restart = ({ kernel }: { kernel: System["kernel"] }) => (
  <span className="block">
    Restart needed
    {kernel && kernel.running !== kernel.newest ? (
      <span translate="no">
        : it runs Linux {kernel.running}, and {kernel.newest} is installed.
      </span>
    ) : (
      "."
    )}
  </span>
)
