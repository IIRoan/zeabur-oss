// Not a part of Zeabur OSS, see updates.tsx: what the jobs write, and how the notes of a release look.
import { useQuery } from "@tanstack/react-query"
import { Badge } from "@zeabur-oss/design-system/components/badge"
import { Button } from "@zeabur-oss/design-system/components/button"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { parse } from "yaml"
import { z } from "zod/mini"
import ListBulletsIcon from "~icons/ph/list-bullets"
import ShieldCheckIcon from "~icons/ph/shield-check"
import SparkleIcon from "~icons/ph/sparkle"
import WarningIcon from "~icons/ph/warning"
import WrenchIcon from "~icons/ph/wrench"

import { isStatus } from "@/api/client"
import { refresh, taskRunsQuery } from "@/api/queries"
import { Ago } from "@/components/bits"
import { useNow } from "@/lib/page-visible"
import type { CHECK, kairosRunQuery, updatesQuery } from "@/routes/cluster/updates-queries"
import { OutLink } from "@/routes/cluster/zeabur-version"

const Note = z.object({ title: z.string(), text: z.string() })
// versions, sources and the names of servers end up in a prompt, so they can't be a text
const Word = z.string().check(z.regex(/^[\w.+/-]*$/))
/** Where a part runs, and its oldest version there. */
const On = z.optional(z.array(z.object({ name: Word, version: Word })))
const Update = z.object({
  name: z.string(),
  group: z.enum(["zeabur", "cluster", "servers"]),
  source: Word,
  current: Word,
  latest: Word,
  releases: z.array(
    z.object({
      version: Word,
      date: z.string(),
      url: z.string().check(z.startsWith("https://github.com/")),
    }),
  ),
  breaking: z.array(Note),
  security: z.array(Note),
  features: z.array(Note),
  fixes: z.array(Note),
  changes: z.array(Note),
  hold: z.optional(z.string()),
  failed: z.optional(z.boolean()),
  /** Its name in Zeabur Catalog. */
  component: z.optional(Word),
  servers: On,
})
export const Updates = z.object({
  checkedAt: z.string(),
  repository: z.string(),
  updates: z.array(Update),
  current: z.array(
    z.object({
      name: z.string(),
      version: z.string(),
      failed: z.optional(z.boolean()),
      /** What Zeabur has tested, if the installed version is newer. */
      tested: z.optional(z.string()),
      servers: On,
    }),
  ),
})
// Debian versions have an epoch and a tilde: 1:2.41-5+deb13u1, 257.8-1~deb13u1
const Debian = z.string().check(z.regex(/^[\w.+:~-]*$/))
/** The updates of the packages of an Ubuntu or Debian server. */
const System = z.object({
  checkedAt: z.string(),
  packages: z.array(
    z.object({
      name: z.string().check(z.regex(/^[a-z0-9][a-z0-9.+-]*(:[a-z0-9]+)?$/)),
      current: Debian,
      latest: Debian,
      security: z.boolean(),
    }),
  ),
  /** Whether it runs an older Linux than it has installed, or asks for a restart. */
  restart: z.boolean(),
  kernel: z.optional(z.object({ running: Debian, newest: Debian })),
  /** Why its packages could not be read. */
  problem: z.optional(z.string()),
})
/** By server. */
export const Systems = z.record(Word, System)
const Failure = z.object({ release: z.string(), reason: z.string() })
export const Kairos = z.object({
  checkedAt: z.string(),
  /** The names of the servers which the job updates. */
  servers: z.array(z.string()),
  /** The system which the servers get next, and its versions of Kairos, Hadron, Linux and K3s. */
  release: z.string(),
  versions: z.record(z.string(), Word),
  /** Whether it is built and tested already. */
  built: z.boolean(),
  waiting: z.array(z.object({ name: z.string(), version: z.string(), reason: z.string() })),
  /** By server. */
  failed: z.record(z.string(), Failure),
  /** Why it could not be built. */
  problem: z.optional(Failure),
  /** What a run does now. A run which is killed leaves this behind. */
  progress: z.optional(z.object({ server: z.nullable(z.string()), step: z.string() })),
})
export type Update = z.infer<typeof Update>
export type Updates = z.infer<typeof Updates>
export type Kairos = z.infer<typeof Kairos>
export type System = z.infer<typeof System>

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
/** `a, b, and c` */
export const and = (names: string[]) =>
  new Intl.ListFormat("en", { type: "conjunction" }).format(names)

/** The servers which have an older version than the newest, with it if that isn't the oldest. */
export function neededOn(u: Update) {
  const needed = (u.servers ?? []).filter((s) => s.version !== u.latest)
  return and(needed.map((s) => (s.version === u.current ? s.name : `${s.name} (${s.version})`)))
}

/** The parts which are older on a server than their newest version, without those which have to wait. */
export const behindOn = (server: string, updates: Update[]) =>
  updates.flatMap((u) => {
    const here =
      u.group === "servers" || u.hold ? undefined : u.servers?.find((s) => s.name === server)
    return here && here.version !== u.latest ? [{ ...u, current: here.version }] : []
  })

/** Its updates in a few words, for the page and the prompt. */
export function systemText({ packages, restart }: System) {
  const security = packages.filter((p) => p.security).length
  return [
    packages.length > 0 ? count(packages.length, "update") : "no updates",
    security > 0 ? `${security} with a security fix` : "",
    restart ? "restart needed" : "",
  ]
    .filter(Boolean)
    .join(", ")
}

/** Whether it has something for the prompt. */
export const isDue = (s: System) => s.packages.length > 0 || s.restart
/** A server's packages in the choice of the person. */
export const systemKey = (server: string, s: System) => `system ${server} ${systemText(s)}`

/** What the person has ticked or unticked. The rest is `fallback`. The keys name what was shown, so a changed update is asked about again. */
export function useChoice() {
  const [picked, setPicked] = useState<Record<string, boolean>>({})
  return {
    is: (key: string, fallback: boolean) => picked[key] ?? fallback,
    set: (key: string, on: boolean) => setPicked((old) => ({ ...old, [key]: on })),
  }
}
export type Choice = ReturnType<typeof useChoice>

/** The JSON of one key, or with `null` that of every key by its name. */
const valueOf = (key: string | null, data: Record<string, string> = {}): unknown =>
  key === null
    ? Object.fromEntries(Object.entries(data).map(([name, text]) => [name, JSON.parse(text)]))
    : data[key] && JSON.parse(data[key])

/** What a job has written into a ConfigMap; `error` also when it can't be used. */
export function useResult<T>(
  query: typeof updatesQuery | typeof kairosRunQuery,
  key: string | null,
  schema: z.ZodMiniType<T>,
) {
  const { data, error, isPending } = useQuery(query)
  // what someone may not read any more, or what is gone, isn't shown from memory
  if (!data || isStatus(error, 403) || isStatus(error, 404)) return { isPending, error }
  try {
    const object = parse(data.yaml) as { data?: Record<string, string> }
    const value = valueOf(key, object.data)
    return { isPending, error, result: value ? schema.parse(value) : undefined }
  } catch {
    return { isPending, error: new Error("unreadable") }
  }
}

/** The runs of a job. What a run has changed is read again after its end, also when it was too short to be seen. */
export function useLastRun(job: typeof CHECK, changed: Parameters<typeof refresh>[0][]) {
  const { data, isPending } = useQuery(taskRunsQuery(job.project, job.job))
  const runs = data?.runs
  const last = runs?.[0]
  const ended = runs && (runs.find((run) => run.status !== "running")?.name ?? "")
  const seen = useRef(ended)
  useEffect(() => {
    if (ended === undefined || ended === seen.current) return
    if (seen.current !== undefined) changed.forEach((query) => void refresh(query))
    seen.current = ended
  }, [ended, changed])
  return {
    isPending,
    running: !!runs?.some((run) => run.status === "running"),
    failed: last?.status === "failed",
    pod: last?.pods.at(-1),
  }
}

/** The jobs run once a day. */
const OLD = 2 * 24 * 3_600_000

/** Whether the result of a daily job is too old to rely on. */
export const useIsOld = () => {
  const now = useNow(60_000)
  return (checkedAt: string) => !(now - Date.parse(checkedAt) < OLD)
}

/** `Ago` stays as it was drawn while its time is the same. This one counts on. */
export const Since = ({ iso }: { iso: string }) => <Ago key={useNow(60_000)} iso={iso} />

export const Badges = ({ update: u }: { update: Update }) => (
  <span className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
    {u.security.length > 0 ? <Badge variant="fail">Security fix</Badge> : null}
    {u.breaking.length > 0 ? <Badge variant="warn">Breaking changes</Badge> : null}
    {u.hold ? <Badge variant="idle">On hold</Badge> : null}
    {u.failed ? <Badge variant="idle">Not checked</Badge> : null}
  </span>
)

const KINDS = ["breaking", "security", "features", "fixes", "changes"] as const

/** What the newer versions of a part change. */
export function Details({ update: u }: { update: Update }) {
  return (
    <div className="flex flex-col gap-5">
      <Notes
        icon={<WarningIcon aria-hidden="true" className="text-warn-strong" />}
        title="Read before you update"
        notes={u.breaking}
      />
      <Notes
        icon={<ShieldCheckIcon aria-hidden="true" className="text-fail-strong" />}
        title="Security"
        notes={u.security}
      />
      <Notes
        icon={<SparkleIcon aria-hidden="true" className="text-brand" />}
        title="New"
        notes={u.features}
      />
      <Notes
        icon={<WrenchIcon aria-hidden="true" className="text-secondary" />}
        title="Fixed"
        notes={u.fixes}
      />
      <Notes
        icon={<ListBulletsIcon aria-hidden="true" className="text-secondary" />}
        title="Changed"
        notes={u.changes}
      />
      {KINDS.every((kind) => u[kind].length === 0) ? (
        <p className="type-body text-secondary">
          There is no summary of these release notes. Read them on GitHub.
        </p>
      ) : null}
      <p className="flex flex-wrap gap-x-4 gap-y-1 type-meta text-secondary">
        Release notes
        {u.releases.map((r) => (
          <OutLink key={r.version} href={r.url}>
            {r.version}
          </OutLink>
        ))}
      </p>
    </div>
  )
}

const NOTES_SHOWN = 4

function Notes({
  icon,
  title,
  notes,
}: {
  icon: ReactNode
  title: string
  notes: z.infer<typeof Note>[]
}) {
  const [all, setAll] = useState(false)
  if (notes.length === 0) return null
  return (
    <div className="flex flex-col gap-2.5">
      <h3 className="flex items-center gap-2 type-body font-medium text-main">
        {icon}
        {title}
      </h3>
      <ul className="flex flex-col gap-2.5 pl-6">
        {(all ? notes : notes.slice(0, NOTES_SHOWN)).map((note) => (
          <li key={note.title} className="flex min-w-0 flex-col gap-0.5 type-body wrap-anywhere">
            <span className="text-pretty text-main">{note.title}</span>
            {note.text ? <span className="text-pretty text-secondary">{note.text}</span> : null}
          </li>
        ))}
      </ul>
      {notes.length > NOTES_SHOWN ? (
        <div className="pl-3">
          <Button variant="ghost" size="xs" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show less" : `Show ${notes.length - NOTES_SHOWN} more`}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
