import fs from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { CheckRepoActions, simpleGit } from 'simple-git'
import {
  absPathIn,
  assetRelPath,
  existsUnder,
  HOME_PATH,
  importTree,
  isIgnoredPath,
  matchStoredReadme,
  moveStored,
  pageRelPath,
  readmeExtension,
  readmeVariants,
  resolveRoot,
  serializePage
} from '../../../helpers/storageFiles.ts'
import { generatePathHash, internalDataPath } from '../../../helpers/common.ts'
import { gitRemoteKind, gitRemoteUrl, isSshRemote } from '../../../helpers/git.ts'
import {
  formatKnownHosts,
  hostKeyRefusal,
  parseKnownHosts,
  sshEndpoint,
  sshHostLabel
} from '../../../helpers/sshHostKeys.ts'
import { resolveStorageHost } from '../../../helpers/storageNetwork.ts'
import { pageFileExtension } from '../../../models/pages.ts'
import type { ImportSummary, StoredFile } from '../../../helpers/storageFiles.ts'
import type { SshEndpoint, TrustedHostKeys } from '../../../helpers/sshHostKeys.ts'
import type { SimpleGit } from 'simple-git'
import type { StoragePolicy } from '../../../models/security.ts'
import type {
  StorageModule,
  StoragePageRef,
  StorageQueuedChange,
  StorageTarget
} from '../../../models/storage.ts'

/** Where the working copy goes when the target has no path configured, per the definition default. */
const DEFAULT_REPO_PATH = './data/repo'

/** What a change with no one person behind it is committed as, per the definition defaults. */
const FALLBACK_AUTHOR = { name: 'Wiki.js', email: 'wiki@example.com' }

/**
 * How many times a stopped rebase is moved on by hand before giving up on it. Each turn settles one
 * replayed commit, so this is far more than a sync ever replays; it exists so that a git that keeps
 * stopping for a reason this module does not understand fails the sync rather than spinning.
 */
const SETTLE_LIMIT = 1000

/** How many moves an unpublished asset is followed back through to find its bytes. */
const MAX_MOVE_HOPS = 100

/**
 * The most characters of an author's own commit message that are kept. An argument to a process is
 * capped by the OS (128 KiB on Linux, less on Windows), and one over it fails the commit — and with
 * it every sync after, since the change stays queued.
 */
const MAX_COMMIT_MESSAGE_LENGTH = 4096

/**
 * How long a batch has to go without a new change before a sync takes it to be finished and publishes
 * it. See `settledChanges`. Long enough to cover a page that is slow to render in the middle of a
 * run, short enough that a run abandoned halfway does not hold the queue up for long.
 */
const BATCH_SETTLE_MS = 2 * 60 * 1000

/**
 * This instance's working copy, as this module keeps it between operations.
 *
 * Cached against the configuration it was set up from, so that changing a setting in the admin area
 * takes effect on the next operation rather than at the next restart.
 */
interface Repo {
  git: SimpleGit
  root: string
  /** The configuration this was prepared from — see `configFingerprint`. */
  fingerprint: string
  /**
   * The ssh command as prepared, before `pinRemote` adds the address to connect to and the host key
   * to expect there. On its own it trusts no server it does not know already.
   */
  sshCommand: string
}

const repos = new Map<string, Repo>()

/** The last operation queued against each target. See `withRepo`. */
const queues = new Map<string, Promise<unknown>>()

/** A fetch in progress for an asset read, per target. See `readBlob`. */
const fetches = new Map<string, Promise<unknown>>()

/** The working copy for this target, as an absolute path. */
function repoDir(target: StorageTarget): string {
  return resolveRoot(target.config.localRepoPath, DEFAULT_REPO_PATH, 'Local Repository Path')
}

/**
 * What the cached repository was prepared from.
 *
 * Every setting `prepareRepo` writes into the repository or uses to reach the remote. A change to any
 * of them has to run the setup again — a new branch, a rotated key, a different URL, the operator
 * allowing or no longer allowing local credentials, another git binary in `config.yml`. The default
 * author is in here because it becomes the repository's own `user.name` and `user.email`, i.e. the
 * committer of every commit; `alwaysUseDefaultAuthor` is not, because `commitAuthor` reads it per
 * commit and there is nothing prepared from it.
 */
function configFingerprint(target: StorageTarget): string {
  const c = target.config
  return JSON.stringify([
    WIKI.models.security.storagePolicy().allowLocalCredentials,
    WIKI.config.gitBinaryPath,
    c.localRepoPath,
    c.authType,
    c.repoUrl,
    c.branch,
    c.sshPrivateKeyMode,
    c.sshPrivateKeyPath,
    c.sshPrivateKeyContent,
    c.verifySSL,
    c.basicUsername,
    c.basicPassword,
    c.defaultName,
    c.defaultEmail
  ])
}

/** Where an inline SSH key is written, one file per target so two of them cannot collide. */
function sshKeyPath(target: StorageTarget): string {
  return internalDataPath('secure', `git-ssh-${target.id}.pem`)
}

/** Where ssh reads the host keys a target trusts, and writes the one it is shown first. */
function knownHostsPath(target: StorageTarget): string {
  return internalDataPath('secure', `git-known-hosts-${target.id}`)
}

/**
 * The remote URL to talk to, with basic credentials folded in where there are any to fold.
 *
 * Built here rather than stored, and never logged: the password is a config value an administrator
 * can rotate, and a URL with it baked in would otherwise sit in the repository's own `.git/config`
 * under a name this module had stopped looking at.
 *
 * `gitRemoteUrl` reads the address first — a bare `server.com/org/repo.git` becomes HTTPS, whatever
 * the auth type, since that reading is what decides whether it is a folder on this machine. Then
 * credentials go into an HTTP URL, the only kind with anywhere to put them; an `ssh://` or
 * `git@host:path` remote authenticates with a key, and a path or `file://` with nothing at all.
 */
function remoteUrl(target: StorageTarget): string {
  const { authType, repoUrl, basicUsername, basicPassword } = target.config
  const url = gitRemoteUrl(repoUrl)
  // -> `https://:@host` is not the same request as `https://host` and some hosts refuse it outright,
  //    so an unset username means the URL is left as it is
  if (authType !== 'basic' || !basicUsername || !/^https?:\/\//i.test(url)) {
    return url
  }
  const credentials = `${encodeURIComponent(basicUsername)}:${encodeURIComponent(basicPassword ?? '')}`
  return url.replace(/^(https?:\/\/)/i, `$1${credentials}@`)
}

/**
 * Whether this target has an SSH key it may use: the auth type is SSH and the key mode it is set to
 * has a value — and for a key read from a file path, the operator allows local credentials, since
 * that file is the server's rather than anything entered for the target. Without one, an SSH remote
 * is reached with no key at all (see `sshCommandFor`), or, while local credentials are allowed, with
 * whatever the server's own ssh would offer.
 */
function hasSshKey(target: StorageTarget, policy: StoragePolicy): boolean {
  const c = target.config
  if (c.authType !== 'ssh') {
    return false
  }
  if (c.sshPrivateKeyMode === 'path') {
    return (
      policy.allowLocalCredentials &&
      typeof c.sshPrivateKeyPath === 'string' &&
      c.sshPrivateKeyPath.trim().length > 0
    )
  }
  return typeof c.sshPrivateKeyContent === 'string' && c.sshPrivateKeyContent.trim().length > 0
}

/**
 * One argument for a POSIX shell, taken literally: single-quoted, with each `'` in it closed, escaped
 * and reopened. Nothing inside single quotes is special to `sh`, newlines included.
 */
function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`
}

/**
 * The ssh command git reaches an SSH remote through.
 *
 * **Without local credentials, this target's own key and nothing of the machine's.** Left to itself,
 * ssh offers every key in the wiki user's `~/.ssh`, whatever its agent holds, and the `IdentityFile`s
 * its config names for the host. Those are the operator's, and they reach whatever the operator gave
 * them: a target pointed at another repository would read it into the wiki, or in push mode
 * force-push over it, as the server. So `-F none` reads no ssh config at all (there is no other way
 * to drop a configured `IdentityFile`), the agent is off, and there is the key given with `-i` and
 * nothing else — or, with no key, no public-key authentication. `BatchMode` stops ssh asking for a
 * password instead.
 *
 * **With local credentials allowed**, ssh as the server runs it — its config, its agent, its keys —
 * with the target's key offered first when it has one.
 *
 * `pinRemote` adds the address to connect to and the host key to expect (`trustSshRemote`) on every
 * fetch.
 *
 * **The key path is shell-quoted.** Git runs `core.sshCommand` through `sh -c` (Git for Windows
 * through its bundled `sh`), and `sshPrivateKeyPath` is whatever `manage:storage` typed: inside
 * double quotes a `$(…)` in it is still a command, and a file of that name is one pull from a
 * repository the target can be pointed at.
 *
 * @param keyPath The key file, or null when the target has none
 */
function sshCommandFor(keyPath: string | null, policy: StoragePolicy): string {
  const key = keyPath ? ` -o IdentitiesOnly=yes -i ${shellQuote(keyPath)}` : ''
  if (policy.allowLocalCredentials) {
    return `ssh${key}`
  }
  const base = 'ssh -F none -o IdentityAgent=none -o BatchMode=yes'
  return keyPath ? `${base}${key}` : `${base} -o PubkeyAuthentication=no`
}

/** An SSH remote as `pinRemote` left it: where it is, and what it is trusted by. */
interface SshRemote {
  endpoint: SshEndpoint
  /** Null until its host key has been seen. */
  trusted: TrustedHostKeys | null
  /** The addresses it was checked to resolve to, or null when ssh is to resolve it. */
  addresses: string[] | null
}

/**
 * Write out the host keys a remote is trusted by, and tell ssh to accept nothing else.
 *
 * **Known by its name, not its address.** `-o HostName=` would otherwise have ssh look the address up
 * in `known_hosts`, so that a key recorded for the server says nothing about it once it moves — and a
 * forged DNS answer leads to a server ssh has never seen, which is what a first connection looks like.
 * `HostKeyAlias` is the name as configured.
 *
 * **A server not seen before is accepted, once** (`accept-new`): ssh writes the key it is presented to
 * the target's own file, which `learnSshHostKey` records. While local credentials are allowed the
 * server's own `known_hosts` is read as well, so a key the operator put there is held to; and a name
 * only the ssh config can resolve keeps the name that config gives it, which is what it is under there.
 *
 * **Or any server at all**, for a target set to accept any host key. The known hosts are `/dev/null`
 * then, since ssh restricts how it signs in to a server it finds under another key.
 */
async function trustSshRemote(repo: Repo, target: StorageTarget, remote: SshRemote): Promise<void> {
  const { endpoint, trusted, addresses } = remote
  const isLocalAllowed = WIKI.models.security.storagePolicy().allowLocalCredentials
  const isAnyAccepted = trusted?.source === 'any'
  const file = knownHostsPath(target)
  await fs.mkdir(path.dirname(file), { recursive: true })
  if (trusted && !isAnyAccepted) {
    // -> Left alone when it says so already: an asset read may be fetching through it right now
    const content = formatKnownHosts(endpoint, trusted.keys)
    if ((await fs.readFile(file, 'utf8').catch(() => null)) !== content) {
      await fs.writeFile(file, content, { encoding: 'utf8', mode: 0o600 })
    }
  } else {
    await fs.rm(file, { force: true })
  }

  // -> Several files may be listed, so a path is quoted for ssh as well as for the shell, and `%` is
  //    a token to it. Forward slashes on Windows too, where a backslash would be an escape
  const files = [
    isAnyAccepted ? '/dev/null' : `"${file.split(path.sep).join('/').replaceAll('%', '%%')}"`
  ]
  if (!trusted && isLocalAllowed) {
    files.push('~/.ssh/known_hosts', '~/.ssh/known_hosts2')
  }
  const options = [
    `StrictHostKeyChecking=${isAnyAccepted ? 'no' : trusted ? 'yes' : 'accept-new'}`,
    `UserKnownHostsFile=${files.join(' ')}`,
    // -> Each of these would have ssh trust, or write down, something other than the key itself
    'UpdateHostKeys=no',
    'VerifyHostKeyDNS=no',
    'CheckHostIP=no'
  ]
  if (trusted || !isLocalAllowed) {
    options.push('GlobalKnownHostsFile=/dev/null')
  }
  if (trusted || addresses) {
    options.push(`HostKeyAlias=${sshHostLabel(endpoint)}`)
  }
  if (addresses) {
    options.push(`HostName=${addresses[0]}`)
  }
  await repo.git.addConfig(
    'core.sshCommand',
    [repo.sshCommand, ...options.map((option) => `-o ${shellQuote(option)}`)].join(' ')
  )
}

/**
 * Record the host key ssh was presented by a server not seen before, and hold the rest of the
 * operation — the push that follows a fetch — to it.
 *
 * There is nothing to record when the server was never reached, or when the operator's own
 * `known_hosts` already had its key.
 */
async function learnSshHostKey(
  repo: Repo,
  target: StorageTarget,
  remote: SshRemote
): Promise<void> {
  const written = await fs.readFile(knownHostsPath(target), 'utf8').catch(() => '')
  const [presented] = parseKnownHosts(written)
  if (presented) {
    const { type, key } = presented
    await WIKI.models.storage.learnHostKey(target, remote.endpoint, { type, key })
    const trusted = await WIKI.models.storage.trustedHostKeys(target, remote.endpoint)
    await trustSshRemote(repo, target, { ...remote, trusted })
  }
}

/**
 * Prepare this instance's working copy, without touching the network.
 *
 * A working copy that exists, is a repository, knows who it is committing as and has `origin`
 * pointing where the configuration says. What is checked out in it is the sync's business — see
 * `checkoutAt` — since a copy prepared on a pod that started a minute ago holds nothing yet.
 */
async function prepareRepo(target: StorageTarget): Promise<Repo> {
  const root = repoDir(target)
  await fs.mkdir(root, { recursive: true })
  /*
    `core.sshCommand`, `credential.helper` and `core.askPass` each name a program git runs, so
    simple-git refuses to set them unless they are allowed by name — a library cannot tell a value an
    administrator typed from one that arrived in a query string, and for most of its users it would
    be the latter.

    Here it is neither. The helper is set to nothing and askpass to `true`, both constants, and so is
    `http.followRedirects`; `http.curloptResolve` pins the remote's host to the address `pinRemote`
    checked. That one, `http.sslVerify` and `core.symlinks` are listed only because simple-git does
    not know them, and warns that it will refuse unknown keys in its next major version. The ssh
    command carries the key's path, and the address and host keys `pinRemote` puts in. The path is either
    `sshPrivateKeyPath` — a `credential` path, used only while the operator allows local credentials
    — or this target's own file under the data directory's `secure` folder, which
    `storage.checkLocalPath` keeps every target out of.
  */
  const git = simpleGit(root, {
    allowConfig: [
      'core.sshCommand',
      'credential.helper',
      'core.askPass',
      'http.followRedirects',
      'http.curloptResolve',
      'http.sslVerify',
      'core.symlinks'
    ]
  })
  // -> The operator's, from `config.yml`: it is a program this server runs
  if (WIKI.config.gitBinaryPath) {
    git.customBinary(WIKI.config.gitBinaryPath)
  }

  /*
    `IS_REPO_ROOT`, emphatically not a bare `checkIsRepo()`. That defaults to
    `rev-parse --is-inside-work-tree`, which is true for any directory *inside* a repository — and the
    default working copy is `<install>/data/repo`, so on any instance whose install directory is itself
    a git checkout (every dev install, and any deployment that pulled the source down with git) the
    answer is yes and `git init` is skipped. Every command after that then runs against the wiki's own
    source repository, which is how this came to fail on a `.gitignore` rule that has nothing to do
    with storage. `--git-dir` resolving to `.git` is the question actually being asked here: is this
    directory the root of its own repository.

    A repository nested inside another one's working tree is fine, and is what this creates: git uses
    the innermost `.git` for commands run here, and reads ignore rules from this root downwards, so
    the outer checkout's `.gitignore` stops applying the moment this exists.
  */
  if (!(await git.checkIsRepo(CheckRepoActions.IS_REPO_ROOT))) {
    WIKI.logger.info(`(STORAGE/GIT) Initializing local repository at ${root}...`)
    await git.init([`--initial-branch=${branchOf(target)}`])
  }

  // -> Without this git escapes any non-ASCII path in its own output, and every path this module
  //    reads back out of a diff would arrive quoted and mangled
  await git.addConfig('core.quotepath', 'false')
  await git.addConfig('user.name', target.config.defaultName || FALLBACK_AUTHOR.name)
  await git.addConfig('user.email', target.config.defaultEmail || FALLBACK_AUTHOR.email)
  await git.addConfig('http.sslVerify', target.config.verifySSL === false ? 'false' : 'true')
  /*
    A symlink in the remote is checked out as a plain file holding its target, never as a link. The
    remote is written to by people who are not administrators of this machine, and a link checked out
    here would be followed by every write and read the sync makes through the working tree: an
    `en/evil -> ../.git` link lets an upload land in `.git/config`, and a `core.fsmonitor` there is a
    command git runs on the next `git add`. `absPathIn` is a lexical check and cannot see a link.

    The index goes too, for a working copy that already has a link checked out: git leaves a link it
    has on disk alone when the setting changes, and only rewrites it once the index no longer vouches
    for it. Every operation that touches the tree starts from `checkoutAt`, which rebuilds the index
    and puts every file back as a file.
  */
  await git.addConfig('core.symlinks', 'false')
  await fs.rm(path.join(root, '.git', 'index'), { force: true })

  /*
    Only the credentials this target is configured with, never the machine's — unless the operator
    allows local credentials (`security.storageAllowLocalCredentials`). Set on every working copy
    regardless of the auth type, since an SSH address with basic auth, or basic auth with no username,
    reaches git with nothing of its own to authenticate with and git would go looking:
    - `core.sshCommand` is always written, so ssh never falls back on the wiki user's keys, agent or
      ssh config (`sshCommandFor`). Rewritten every time, so a key that was removed goes with it.
    - An empty `credential.helper` clears every helper configured above this repository, the
      URL-scoped ones included (Git Credential Manager, `gh`, a `.git-credentials` store): each
      would hand over whatever it holds for the host, and one token for `github.com` answers for
      every repository there.
    - `core.askPass` is `true`, which answers every prompt with nothing. It outranks `SSH_ASKPASS`
      and a global `core.askPass`, which may be a script that prints a token. simple-git already
      strips `GIT_ASKPASS` from the environment.
    The credentials in an HTTPS URL (`remoteUrl`) are the only ones git ever needs to ask for. With
    local credentials allowed, the last two are taken out of this repository's own config again, so
    that what is configured above it applies.
  */
  const policy = WIKI.models.security.storagePolicy()
  let keyPath: string | null = null
  if (hasSshKey(target, policy)) {
    let file: string = target.config.sshPrivateKeyPath
    if (target.config.sshPrivateKeyMode !== 'path') {
      file = sshKeyPath(target)
      await fs.mkdir(path.dirname(file), { recursive: true })
      // -> Trailing newline and 0600, both of which ssh insists on: it refuses a key file other
      //    users can read, and a key without the final newline
      await fs.writeFile(file, `${target.config.sshPrivateKeyContent.trimEnd()}\n`, {
        encoding: 'utf8',
        mode: 0o600
      })
    }
    // -> ssh drops an `-i` file it cannot read and then offers the default `~/.ssh/id_*` keys in its
    //    place, `IdentitiesOnly` or not, so a key path that is not there means no key at all
    try {
      await fs.access(file, fs.constants.R_OK)
      keyPath = file
    } catch {
      WIKI.logger.warn(`(STORAGE/GIT) The SSH key ${file} cannot be read; connecting with none.`)
    }
  }
  const sshCommand = sshCommandFor(keyPath, policy)
  await git.addConfig('core.sshCommand', sshCommand)
  if (policy.allowLocalCredentials) {
    for (const key of ['credential.helper', 'core.askPass']) {
      // -> Exits non-zero when there is nothing to remove, which is the usual case
      await git.raw(['config', '--local', '--unset-all', key]).catch(() => {})
    }
  } else {
    await git.addConfig('credential.helper', '')
    await git.addConfig('core.askPass', 'true')
  }
  // -> A redirect is a second host, which `pinRemote` never checked and git would resolve itself
  await git.addConfig('http.followRedirects', 'false')

  // -> The working copy outlives any one run of the wiki and anybody with a shell on this machine can
  //    be in the middle of something in it, so one that arrives mid-rebase is put back before it is
  //    used rather than left to fail every commit made against it
  await abortInterrupted({ git })

  // -> Rewritten rather than added to: the URL carries the credentials, so a remote left over from a
  //    previous configuration would still be reachable under its old ones
  const remotes = await git.getRemotes()
  for (const remote of remotes) {
    await git.removeRemote(remote.name)
  }
  if (target.config.repoUrl) {
    await git.addRemote('origin', remoteUrl(target))
  }

  return {
    git,
    root,
    fingerprint: configFingerprint(target),
    sshCommand
  }
}

/**
 * Run something against this instance's working copy of a target, one operation at a time.
 *
 * Git takes a lock on the index for the length of a write, so two operations landing together would
 * have one of them fail on `index.lock` rather than wait. This serializes within the process only;
 * what keeps two instances from syncing the same target at once is `exclusive`.
 */
async function withRepo<T>(target: StorageTarget, run: (repo: Repo) => Promise<T>): Promise<T> {
  const turn = async () => {
    let repo = repos.get(target.id)
    if (!repo || repo.fingerprint !== configFingerprint(target)) {
      repo = await prepareRepo(target)
      repos.set(target.id, repo)
    }
    return run(repo)
  }
  // -> The repository is prepared inside the turn, and the queue is kept apart from it. A queue that
  //    lived on the prepared entry would give two operations arriving before there was one an entry
  //    each, and a changed setting a new entry beside whatever was still running on the old one — two
  //    queues over one working copy, and the index lock this exists to avoid.
  const result = (queues.get(target.id) ?? Promise.resolve()).then(turn, turn)
  // -> The queue holds the settled outcome rather than the result, so one failed operation does not
  //    reject every operation queued behind it
  queues.set(
    target.id,
    result.catch(() => {})
  )
  return result
}

/**
 * Run a sync of a target here, provided no other instance is running one.
 *
 * Every instance of an HA set has a working copy of its own, and any of them may be the one the
 * scheduler hands the next sync to — or the one the load balancer hands a Force Sync to. What they
 * share is the database: the queue of changes nobody has published yet and the commit the wiki last
 * agreed with the remote on. So the work is one at a time per target across all of them, and each
 * instance's working copy is rebuilt from those two at the start of it.
 *
 * @param busy What to report when another instance already has it
 */
async function exclusive(
  target: StorageTarget,
  busy: string,
  run: (repo: Repo) => Promise<string>
): Promise<string> {
  const outcome = await WIKI.models.storage.exclusivelyFor(target, () => withRepo(target, run))
  return outcome.busy ? busy : outcome.result
}

/** The branch a target syncs, as configured. */
function branchOf(target: StorageTarget): string {
  return target.config.branch || 'main'
}

/** Which way a target syncs. See the definition's `syncMode`. */
function modeOf(target: StorageTarget): 'sync' | 'push' | 'pull' {
  const mode = target.config.syncMode
  return mode === 'push' || mode === 'pull' ? mode : 'sync'
}

/**
 * Whether the wiki's own changes are recorded for this target at all.
 *
 * Not in Pull only, the mode that makes the remote the only author: nothing queued would ever be
 * sent, and a queue that is never drained is a row per page save for ever.
 */
function acceptsWrites(target: StorageTarget): boolean {
  return modeOf(target) !== 'pull'
}

/**
 * Where this target last agreed with its remote, if that is still the remote it is pointed at.
 *
 * Recorded against a URL and a branch and only good for those: a commit of a repository the target
 * has since been pointed away from is nothing to diff against, so the next sync starts again from
 * whatever the new remote has.
 */
async function syncedCommit(target: StorageTarget): Promise<string | null> {
  const state = await WIKI.models.storage.syncStateFor(target)
  if (
    !state ||
    state.remote !== (target.config.repoUrl || '') ||
    state.branch !== branchOf(target)
  ) {
    return null
  }
  return state.commit
}

/** What a ref points at here, or null for one this working copy does not have. */
async function resolveRef(repo: Repo, ref: string): Promise<string | null> {
  // -> `--verify --quiet` exits non-zero for a ref that does not exist, which simple-git raises
  return repo.git.raw(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).then(
    (out) => out.trim() || null,
    () => null
  )
}

/** Whether this working copy has a commit, which a fresh one has not until it has fetched. */
async function hasCommit(repo: Repo, commit: string): Promise<boolean> {
  return repo.git.raw(['cat-file', '-e', `${commit}^{commit}`]).then(
    () => true,
    () => false
  )
}

/** Whether git would send an HTTP(S) remote through a proxy named in the environment. */
function hasProxyEnv(): boolean {
  return ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy'].some(
    (name) => Boolean(process.env[name])
  )
}

/**
 * Check where the remote leads against the storage settings, and make git connect to exactly the
 * address checked — before every fetch, so before every push too, since a push is never made without
 * one in the same operation.
 *
 * Git and ssh resolve the host themselves, so checking a name and handing it over would let a second
 * lookup answer differently (DNS rebinding). So the checked address goes with it: `-o HostName=` on
 * the ssh command, `http.curloptResolve` for HTTP(S) (the certificate is still checked against the
 * name), and the address itself in place of the name for the git protocol, which has neither. An ssh
 * remote also gets the host key to expect there — see `trustSshRemote`.
 *
 * Two cases are left to resolve where they always did, when the name does not resolve here: an
 * HTTP(S) remote while a proxy is set in the environment, since the proxy resolves it; and an SSH
 * remote while local credentials are allowed, since the server's ssh config may name it as an alias.
 * Both are the operator's configuration rather than anything typed into the target.
 *
 * @returns The remote as ssh was told to reach it, or null when it is not reached over SSH
 * @throws When the remote is not on another machine, or leads somewhere the settings do not allow
 */
async function pinRemote(
  repo: Repo,
  target: StorageTarget,
  policy: StoragePolicy
): Promise<SshRemote | null> {
  const repoUrl: string = target.config.repoUrl ?? ''
  // -> Refused on save as well; this is the module not taking a stored value's word for it
  if (gitRemoteKind(repoUrl) !== 'network') {
    throw new Error(
      'The Repository URI has to be a repository on another server: an https://, http://, ssh:// or git:// URL, or user@host:path.'
    )
  }
  const url = gitRemoteUrl(repoUrl)
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(url)?.[1].toLowerCase() ?? 'ssh'
  let host: string
  let port: string
  if (url.includes('://')) {
    const parsed = new URL(url)
    host = parsed.hostname
    port =
      parsed.port ||
      ({ https: '443', http: '80', git: '9418' } as Record<string, string>)[scheme] ||
      '22'
  } else {
    // -> `[user@]host:path`, the host bracketed when it is an IPv6 address
    host = /^(?:[^@/]*@)?(\[[^\]]*\]|[^:/]*):/.exec(url)?.[1] ?? ''
    port = '22'
  }
  const bare = host.replace(/^\[|\]$/g, '')
  const resolvesElsewhere =
    ((scheme === 'https' || scheme === 'http') && hasProxyEnv()) ||
    (isSshRemote(repoUrl) && policy.allowLocalCredentials)
  let addresses: string[] | null
  try {
    addresses = await resolveStorageHost(bare, policy)
  } catch (err: any) {
    if (resolvesElsewhere && ['ENOTFOUND', 'EAI_AGAIN', 'ENODATA'].includes(err?.code)) {
      addresses = null
    } else {
      throw err
    }
  }
  const bracket = (address: string) => (address.includes(':') ? `[${address}]` : address)

  if (isSshRemote(repoUrl)) {
    const endpoint = sshEndpoint(bare, Number(port))
    const trusted = await WIKI.models.storage.trustedHostKeys(target, endpoint)
    const remote = { endpoint, trusted, addresses }
    await trustSshRemote(repo, target, remote)
    return remote
  }
  if (scheme === 'https' || scheme === 'http') {
    // -> A literal address needs no pinning, and curl's `host:port:addresses` cannot carry an IPv6
    //    one. Every address is pinned, which keeps curl's fallback from one to the next
    if (addresses && !net.isIP(bare)) {
      await repo.git.addConfig(
        'http.curloptResolve',
        `${bare}:${port}:${addresses.map(bracket).join(',')}`
      )
    } else {
      await repo.git
        .raw(['config', '--local', '--unset-all', 'http.curloptResolve'])
        .catch(() => {})
    }
  } else if (addresses) {
    const parsed = new URL(url)
    parsed.hostname = bracket(addresses[0])
    await repo.git.remote(['set-url', 'origin', parsed.toString()])
  }
  return null
}

/**
 * Fetch, checking the host key of an SSH remote.
 *
 * @throws With what ssh said, or with what an administrator has to know when it is the host key that
 *   was refused, of which ssh says little that the admin area could show
 */
async function fetchOrigin(
  repo: Repo,
  target: StorageTarget,
  remote: SshRemote | null
): Promise<void> {
  try {
    await repo.git.raw(['fetch', '--prune', 'origin'])
  } catch (err: any) {
    const said = String(err?.message ?? '')
    if (remote && said.includes('Host key verification failed')) {
      const presented = /key sent by the remote host is\s+(SHA256:[A-Za-z0-9+/]+)/.exec(said)?.[1]
      throw new Error(hostKeyRefusal(remote.endpoint, remote.trusted, presented ?? null), {
        cause: err
      })
    }
    throw err
  } finally {
    // -> Even when the fetch failed: a server is first met before its key has been given access
    if (remote && !remote.trusted) {
      await learnSshHostKey(repo, target, remote)
    }
  }
}

/**
 * Bring the remote's branches into this working copy, without touching what is checked out.
 *
 * A remote that does not have the branch yet is the ordinary state of a repository somebody has just
 * created, and the first push is what creates it — 2.x refused to start at all in that case, which
 * made an empty remote something an administrator had to go and fix by hand before the wiki would
 * talk to it. What is still worth refusing is a branch that exists nowhere on a remote that has other
 * branches, because that is a typo rather than a beginning.
 *
 * @returns The commit the remote's branch is on, or null when it does not have the branch yet
 */
async function fetchRemote(repo: Repo, target: StorageTarget): Promise<string | null> {
  const policy = WIKI.models.security.storagePolicy()
  // -> Said here rather than left to ssh, whose answer would be a bare "Permission denied
  //    (publickey)". Every operation that reaches the remote fetches first, the push included
  if (
    !policy.allowLocalCredentials &&
    isSshRemote(target.config.repoUrl ?? '') &&
    !hasSshKey(target, policy)
  ) {
    throw new Error(
      target.config.authType === 'ssh' && target.config.sshPrivateKeyMode === 'path'
        ? 'This repository is reached over SSH, and this target reads its key from a file on the server, which is allowed only while "Allow Use of Local Credentials / Environment Variables" is on under Admin → Security → Outbound Access. Paste the key\'s contents instead.'
        : 'This repository is reached over SSH, and this target has no SSH key to authenticate with. Set the authentication type to SSH and give it a private key: the server\'s own SSH keys and agent are used only while "Allow Use of Local Credentials / Environment Variables" is on under Admin → Security → Outbound Access.'
    )
  }
  await fetchOrigin(repo, target, await pinRemote(repo, target, policy))
  const branch = branchOf(target)
  const head = await resolveRef(repo, `refs/remotes/origin/${branch}`)
  if (head) {
    return head
  }
  const others = (await repo.git.raw(['branch', '-r', '--format=%(refname:lstrip=3)']))
    .split('\n')
    .map((name) => name.trim())
    .filter((name) => name && name !== 'HEAD')
  if (others.length > 0) {
    throw new Error(
      `(STORAGE/GIT) The branch "${branch}" does not exist on the remote, which has ${others.join(', ')}. Check the branch name, or create it on the remote first.`
    )
  }
  return null
}

/**
 * Put the working copy at a commit, exactly: that commit's files and nothing else.
 *
 * This is what keeps the working copy a cache. Whatever was left in it — by a process that died part
 * way through a rebase, by an earlier sync whose push failed, by somebody with a shell — is not what a
 * sync builds on; the commit the wiki last agreed with the remote on is. So all of it goes, an
 * unfinished rebase and a stale index lock included: nothing else can be using this working copy
 * while a sync holds it, so a lock still there is one nobody is coming back for.
 *
 * @param commit Null for a branch with nothing on it yet, which leaves an empty one to commit into
 */
async function checkoutAt(repo: Repo, branch: string, commit: string | null): Promise<void> {
  await fs.rm(path.join(repo.root, '.git', 'index.lock'), { force: true })
  await abortInterrupted(repo)
  if (commit) {
    await repo.git.raw(['checkout', '--force', '-B', branch, commit])
  } else {
    await repo.git.raw(['symbolic-ref', 'HEAD', `refs/heads/${branch}`])
    await repo.git.raw(['update-ref', '-d', `refs/heads/${branch}`]).catch(() => null)
    await repo.git.raw(['read-tree', '--empty'])
  }
  await repo.git.raw(['clean', '-ffdx'])
}

/** One change in a batch, as the batch's commit message lists it. */
interface BatchEntry {
  kind: 'page' | 'asset'
  label: string
  message: string
}

/** The changes of a batch replayed so far, staged and waiting to be committed as one. */
interface OpenBatch {
  id: string
  paths: Set<string>
  entries: BatchEntry[]
  by: { actorId: string | null; date: Date }
}

/**
 * Commit the changes queued for this target, in the order they were made — one commit each, except
 * that the changes of a batch (`storage.inBatch`) are committed together, as one.
 *
 * Each is replayed as it was recorded: the file as it was written, by whoever wrote it, dated when
 * they did. What the replay adds is only what can be read off the working copy at that point —
 * whether a page being written is new, and whether a file being moved is there to move.
 *
 * A change that leaves the tree as it was — a page saved without a change to its stored form, a file
 * under one of the repository's own ignore rules, a move of something the repository never had —
 * commits nothing, and still counts as published: there is nothing left of it to send.
 *
 * **A batch is staged, not committed, until it is over.** Its files are written and added as its
 * changes come up, and the commit is made when a change from another batch comes along, or the queue
 * ends. Somebody else's save that falls in between is committed on its own with only its own paths
 * (`commitPaths` names them, which leaves everything else staged where it is) — unless it touches a
 * file the open batch has already staged, in which case the batch is committed first, so that the
 * history never shows the later save's version of a file under the earlier change.
 *
 * @returns The ids of the changes replayed, which the caller drops from the queue once they have
 *   reached the remote
 */
async function replay(
  repo: Repo,
  target: StorageTarget,
  changes: StorageQueuedChange[]
): Promise<number[]> {
  const replayed: number[] = []
  const inRepo = existsUnder(repo.root)
  let batch: OpenBatch | null = null

  const closeBatch = async () => {
    if (batch) {
      await commitPaths(repo, target, [...batch.paths], batchMessageOf(batch.entries), batch.by)
      batch = null
    }
  }

  for (const change of changes) {
    // -> A home page filed as a README goes under the name the repository already has for it, which
    //    only the working copy can say: the change was queued on the request path, without looking
    const relPath =
      change.kind === 'page' ? await matchStoredReadme(target, change.path, inRepo) : change.path
    const previousPath =
      change.kind === 'page'
        ? await matchStoredReadme(target, change.previousPath ?? null, inRepo)
        : change.previousPath

    const open = batch as OpenBatch | null
    if (open && open.id !== change.batchId) {
      if (change.batchId || [relPath, previousPath].some((p) => p && open.paths.has(p))) {
        await closeBatch()
      }
    }

    const staged = await stageChange(repo, change, relPath, previousPath)
    if (staged) {
      if (change.batchId) {
        batch ??= {
          id: change.batchId,
          paths: new Set(),
          entries: [],
          by: { actorId: change.actorId, date: change.createdAt }
        }
        staged.paths.forEach((p) => batch!.paths.add(p))
        batch.entries.push({ kind: change.kind, label: change.label, message: staged.message })
        // -> Dated by the last of its changes, which is when the work it records was finished
        batch.by.date = change.createdAt
      } else {
        await commitPaths(repo, target, staged.paths, staged.message, {
          actorId: change.actorId,
          date: change.createdAt
        })
      }
    }
    replayed.push(change.id)
  }
  await closeBatch()
  return replayed
}

/**
 * Do to the working copy what one queued change did, and stage it — everything but the commit.
 *
 * @returns The paths it staged and the message its commit would carry, or null when there was nothing
 *   to stage: a file under one of the repository's own ignore rules, a move of something it never had
 */
async function stageChange(
  repo: Repo,
  change: StorageQueuedChange,
  relPath: string,
  previousPath: string | null | undefined
): Promise<{ paths: string[]; message: string } | null> {
  if (change.op === 'put') {
    const data = await WIKI.models.storage.queuedData(change.id)
    const filePath = absPathIn(repo.root, relPath)
    // -> Which of the two verbs a page's commit gets. Read before the write, since afterwards every
    //    page looks like one that was already there.
    const existed = await fs.access(filePath).then(
      () => true,
      () => false
    )
    if (!data || (await isIgnored(repo, relPath))) {
      return null
    }
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    await fs.writeFile(filePath, data)
    await repo.git.raw(['add', '--', relPath])
    return {
      paths: [relPath],
      message:
        commitMessageOf(change.message) ||
        (change.kind === 'page'
          ? `docs: ${existed ? 'update' : 'create'} ${change.label}`
          : `docs: upload ${change.label}`)
    }
  }
  if (change.op === 'delete') {
    await fs.rm(absPathIn(repo.root, relPath), { force: true })
    // -> From the index rather than `git rm`, which fails on a path git has never heard of — an
    //    ordinary situation here, for a file deleted before this target was enabled
    await repo.git.raw(['rm', '--cached', '--ignore-unmatch', '--quiet', '--', relPath])
    return { paths: [relPath], message: `docs: delete ${change.label}` }
  }
  if (previousPath && (await moveStored(repo.root, previousPath, relPath)) === 'moved') {
    const paths = [previousPath, relPath]
    for (const moved of paths) {
      await repo.git.add(['-A', '--', moved])
    }
    return { paths, message: `docs: rename ${change.previousLabel} to ${change.label}` }
  }
  return null
}

/**
 * The message a batch is committed with.
 *
 * The subject is the one message every change in it was given when they all agree — a run that only
 * retagged pages says so once — and otherwise how many files it touched. The body lists the files,
 * each with its own message when they differ, cut short of `MAX_COMMIT_MESSAGE_LENGTH` with a count of
 * what was left out, since a batch can be thousands of pages long.
 */
function batchMessageOf(entries: BatchEntry[]): string {
  const first = entries[0]?.message ?? ''
  if (entries.length === 1) {
    return first
  }
  const shared = entries.every((entry) => entry.message === first)
  const noun = entries.every((entry) => entry.kind === 'page') ? 'pages' : 'files'
  const subject = shared ? first : `docs: update ${entries.length} ${noun}`
  const lines: string[] = []
  let length = subject.length + 2
  for (const [idx, entry] of entries.entries()) {
    const line = shared ? `- ${entry.label}` : `- ${entry.label}: ${entry.message.split('\n')[0]}`
    // -> Room kept for the closing line that says how many more there were
    if (length + line.length + 1 > MAX_COMMIT_MESSAGE_LENGTH - 40) {
      lines.push(`- … and ${entries.length - idx} more`)
      break
    }
    lines.push(line)
    length += line.length + 1
  }
  return `${subject}\n\n${lines.join('\n')}`
}

/**
 * The queued changes a sync may publish now: all of them, up to the first change of a batch that is
 * still being written.
 *
 * A batch is a run of work spread over many requests, and nothing marks its end — so it counts as
 * over once `BATCH_SETTLE_MS` has gone by without another change joining it. Publishing one before
 * then would split it into a commit per sync it straddled, which is what the batch is there to avoid.
 * Everything queued after its first change waits with it, the wiki's other saves included, since a
 * later save may be to a file the batch is still going to write and the order of the two matters.
 * The cost is that publishing pauses for as long as the run lasts; a run abandoned halfway lets go of
 * the queue by itself, the same few minutes later.
 */
function settledChanges(queue: StorageQueuedChange[]): StorageQueuedChange[] {
  const latest = new Map<string, number>()
  for (const change of queue) {
    if (change.batchId) {
      const at = change.createdAt.getTime()
      latest.set(change.batchId, Math.max(latest.get(change.batchId) ?? 0, at))
    }
  }
  const now = Temporal.Now.instant().epochMilliseconds
  const open = queue.findIndex(
    (change) => change.batchId && now - latest.get(change.batchId)! < BATCH_SETTLE_MS
  )
  return open < 0 ? queue : queue.slice(0, open)
}

/**
 * What git has stopped in the middle of, if anything.
 *
 * A rebase or a merge that hits a conflict is not an operation that failed and ended — it is one that
 * is still going, waiting for somebody to resolve it, with the index unmerged until they do.
 */
async function interruptedBy(repo: { git: SimpleGit }): Promise<'rebase' | 'merge' | null> {
  const gitDir = await repo.git.revparse(['--absolute-git-dir'])
  const exists = (name: string) =>
    fs.stat(path.join(gitDir, name)).then(
      () => true,
      () => false
    )
  // -> Two directories because there are two rebase backends: `rebase-merge` for the default one and
  //    `rebase-apply` for `--apply`, which is what somebody working in the repository by hand may well
  //    have left behind
  if ((await exists('rebase-merge')) || (await exists('rebase-apply'))) {
    return 'rebase'
  }
  return (await exists('MERGE_HEAD')) ? 'merge' : null
}

/**
 * Put the working copy back the way it was before an operation git could not finish.
 *
 * An unfinished rebase holds the index unmerged, and git refuses to check out a branch or make a
 * commit against an unmerged index.
 */
async function abortInterrupted(repo: { git: SimpleGit }): Promise<void> {
  const interrupted = await interruptedBy(repo)
  if (!interrupted) {
    return
  }
  WIKI.logger.warn(`(STORAGE/GIT) Rolling back an unfinished ${interrupted}...`)
  await repo.git.raw([interrupted, '--abort'])
}

/** The paths a stopped merge or rebase has left unresolved. */
async function unmergedPaths(repo: { git: SimpleGit }): Promise<string[]> {
  const raw = await repo.git.raw(['diff', '--name-only', '--diff-filter=U', '-z']).catch(() => '')
  return [...new Set(raw.split('\0').filter((p) => p !== ''))]
}

/**
 * Move the commits made since `base` onto the remote's branch, the remote winning whatever collides.
 *
 * `--onto` with `base` spelled out, rather than a pull: what goes on top of the remote is exactly the
 * commits the replay just made, whatever the remote's history has done in the meantime — including
 * having been rewritten underneath the commit the wiki last synced.
 *
 * A rebase stops at the first conflict and waits for a human, and this one has none: nobody is looking
 * at this working copy and the sync that started it returns to a scheduler. So a conflicted rebase is
 * rolled back and run again with the remote winning every hunk that changed on both sides — the
 * direction a sync already has, where what comes back replaces what is in the wiki and the version it
 * replaced is still in that page's history. `-X ours` reads backwards until you remember which way
 * round a rebase is: the wiki's commits are the ones being replayed, so *theirs* is the wiki and
 * *ours* is the remote.
 *
 * What `-X` cannot settle is a file one side changed and the other deleted, there being no hunk to
 * prefer. `settleRebase` finishes those by hand, the same way round. A sync that stopped there would
 * not be one failed sync but every sync after it, since the queue it failed to publish is still the
 * queue the next one starts from.
 *
 * @returns The paths that conflicted, for the report
 */
async function rebaseOnto(repo: Repo, branch: string, base: string): Promise<string[]> {
  const onto = ['--onto', `refs/remotes/origin/${branch}`, base, branch]
  try {
    await repo.git.raw(['rebase', ...onto])
    return []
  } catch (err: any) {
    const conflicted = await unmergedPaths(repo)
    await abortInterrupted(repo)
    // -> Nothing unmerged means the rebase failed for something resolving conflicts cannot fix
    if (conflicted.length < 1) {
      throw err
    }
    WIKI.logger.warn(
      `(STORAGE/GIT) ${conflicted.length} path(s) conflict with origin/${branch}; taking the remote's version...`
    )
    try {
      await repo.git.raw(['rebase', '-X', 'ours', ...onto])
    } catch (retryErr: any) {
      await settleRebase(repo, retryErr)
    }
    return conflicted
  }
}

/**
 * Finish a stopped rebase by taking the remote's side of every path it stopped on.
 *
 * During a rebase stage 2 of an unmerged path is the side being rebased onto, which is the remote:
 * where it has the file, its version is checked out, and where it has not, the file goes. A commit
 * that leaves nothing staged once that is done had nothing in it the remote did not overrule, and is
 * skipped rather than made empty.
 */
async function settleRebase(repo: Repo, cause: Error): Promise<void> {
  for (let turn = 0; (await interruptedBy(repo)) === 'rebase'; turn++) {
    const unmerged = await unmergedPaths(repo)
    if (turn >= SETTLE_LIMIT || (turn > 0 && unmerged.length < 1)) {
      await abortInterrupted(repo)
      throw cause
    }
    for (const relPath of unmerged) {
      const stages = await repo.git.raw(['ls-files', '--unmerged', '-z', '--', relPath])
      if (stages.split('\0').some((entry) => /^\d+ [0-9a-f]+ 2\t/.test(entry))) {
        await repo.git.raw(['checkout', '--ours', '--', relPath])
        await repo.git.raw(['add', '--', relPath])
      } else {
        await repo.git.raw(['rm', '--cached', '--quiet', '--', relPath])
        await fs.rm(absPathIn(repo.root, relPath), { force: true })
      }
    }
    const staged = await repo.git.raw(['diff', '--cached', '--quiet']).then(
      () => false,
      () => true
    )
    // -> Stopping again on the next commit raises, and is the next turn of this loop
    await repo.git
      .raw(staged ? ['-c', 'core.editor=true', 'rebase', '--continue'] : ['rebase', '--skip'])
      .catch(() => null)
  }
}

/**
 * A file as a commit has it, fetching the commit first if this working copy has never seen it.
 *
 * Read out of git rather than off the working tree, which on any given instance is wherever its last
 * sync left it — or part way through the next one. Not through `withRepo` once the working copy is
 * prepared, for the same reason: a read must not wait for a sync's push, and the one thing it may need
 * from the network is a fetch, which git does not take the index lock for.
 */
async function readBlob(
  target: StorageTarget,
  commit: string,
  relPath: string
): Promise<Buffer | null> {
  const cached = repos.get(target.id)
  const repo =
    cached?.fingerprint === configFingerprint(target)
      ? cached
      : await withRepo(target, async (prepared) => prepared)
  if (!(await hasCommit(repo, commit))) {
    if (!target.config.repoUrl) {
      return null
    }
    // -> One fetch per target however many reads arrive at a cold instance together
    let fetching = fetches.get(target.id)
    if (!fetching) {
      fetching = fetchRemote(repo, target).finally(() => fetches.delete(target.id))
      fetches.set(target.id, fetching)
    }
    await fetching
  }
  const object = `${commit}:${relPath}`
  const exists = await repo.git.raw(['cat-file', '-e', object]).then(
    () => true,
    () => false
  )
  return exists ? ((await repo.git.binaryCatFile(['blob', object])) as Buffer) : null
}

/** Whether the repository's own ignore rules exclude this path. */
async function isIgnored(repo: Repo, relPath: string): Promise<boolean> {
  try {
    // -> Raw, for the `--`: a path is never read as an option, whatever it starts with
    return (await repo.git.raw(['check-ignore', '--', relPath])).trim().length > 0
  } catch {
    // -> `check-ignore` exits non-zero when nothing matches, which simple-git raises
    return false
  }
}

/**
 * Who to attribute a commit to: whoever made the change, or the target's configured stand-in.
 *
 * `alwaysUseDefaultAuthor` is the stand-in for everything, for a repository whose history should not
 * carry the wiki's accounts — a public mirror, or an instance whose users did not agree to have their
 * name and address published with every edit they make. The actor is not looked up at all in that
 * case rather than looked up and discarded, so there is nothing to leak by mistake.
 *
 * The committer is the default author either way: it comes from the repository's own `user.name` and
 * `user.email`, which `prepareRepo` sets from these same two settings. This decides the *author*,
 * which is the half of a commit that git shows and that would otherwise name the person.
 */
async function commitAuthor(target: StorageTarget, actorId?: string | null): Promise<string> {
  const name = target.config.defaultName || FALLBACK_AUTHOR.name
  const email = target.config.defaultEmail || FALLBACK_AUTHOR.email
  if (target.config.alwaysUseDefaultAuthor) {
    return `${name} <${email}>`
  }
  const actor = await WIKI.models.storage.actorFor(actorId)
  return `${actor?.name || name} <${actor?.email || email}>`
}

/**
 * Commit whatever is staged at these paths, and nothing if that is nothing.
 *
 * The empty check is not an optimization. Every page save is replayed through this, and most of them
 * saved a page whose stored form had not actually changed — a re-publish, a tag reordered into the
 * same order — so without it the repository would fill with empty commits that say a file changed
 * when it did not.
 *
 * @param by Who made the change and when. The date is when it was made in the wiki rather than when
 *   the sync got round to committing it, which is what the committer date already says.
 */
async function commitPaths(
  repo: Repo,
  target: StorageTarget,
  paths: string[],
  message: string,
  by: { actorId?: string | null; date?: Date } = {}
): Promise<boolean> {
  const staged = await repo.git.raw(['diff', '--cached', '--name-only', '--', ...paths])
  if (!staged.trim()) {
    return false
  }
  // -> Raw, for the `--` that keeps a path from being read as an option -- `commit()` puts the paths
  //    straight after the message with nothing in between
  await repo.git.raw([
    'commit',
    '-m',
    message,
    `--author=${await commitAuthor(target, by.actorId)}`,
    ...(by.date ? [`--date=${by.date.toISOString()}`] : []),
    '--',
    ...paths
  ])
  return true
}

/**
 * A commit message given by a person — a page save's reason for change — made safe to hand git, or
 * empty when nothing of it is left.
 *
 * Nothing here is about the command: git is spawned without a shell and the message is the value of
 * `-m`, so it cannot be read as anything but the message. It is about what the message does to the
 * terminal of whoever reads the history, and what it does to the commit:
 * - Control characters other than a tab and a newline are dropped. Escape sequences in a commit
 *   message reach a terminal untouched through `git log`, where they can recolour, rewrite or hide
 *   lines, retitle the window and, through OSC 52, write the clipboard. A NUL would fail the spawn.
 * - So are the bidirectional embedding, override and isolate characters, which make a line display
 *   in an order other than the one it is stored in. Right-to-left text needs none of them.
 * - It is cut to `MAX_COMMIT_MESSAGE_LENGTH`.
 */
function commitMessageOf(given: string | null | undefined): string {
  const kept: string[] = []
  for (const char of (given ?? '').replace(/\r\n?/g, '\n')) {
    const code = char.codePointAt(0)!
    const isControl =
      (code < 0x20 && char !== '\n' && char !== '\t') || (code >= 0x7f && code <= 0x9f)
    const isBidiControl = (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)
    if (isControl || isBidiControl) {
      continue
    }
    kept.push(char)
    if (kept.length >= MAX_COMMIT_MESSAGE_LENGTH) {
      break
    }
  }
  return kept.join('').trim()
}

/** A page's path as a commit message names it: its locale and where it sits. */
function pageLabel(ref: StoragePageRef): string {
  return `[${ref.locale}] ${ref.path || '/'}`
}

/** An asset's path as a commit message names it. */
function assetLabel(ref: { locale: string; folderPath: string; fileName: string }): string {
  return `[${ref.locale}] ${ref.folderPath ? `${ref.folderPath}/` : ''}${ref.fileName}`
}

/** One entry of a `--name-status` diff. */
interface DiffEntry {
  status: string
  segments: string[]
  previousSegments?: string[]
}

/**
 * What changed between two commits, as paths this module can act on.
 *
 * Read with `--name-status -M` rather than through a diff summary because the three things that
 * matter here are exactly what that reports: whether a path arrived, went, or moved. A summary of
 * insertions and deletions cannot tell a deleted file from one emptied to nothing, and 2.x guessed at
 * that from the line counts.
 *
 * A path `isIgnoredPath` rules out is left out here, as it is from Import Everything: a `.vscode/`
 * folder is not a folder the wiki can create, and a `.editorconfig` is not an asset. A rename across
 * that line keeps only the side the wiki can see, so moving a file into an ignored folder deletes it
 * and moving one out of it adds it.
 */
async function changedPaths(repo: Repo, from: string, to: string): Promise<DiffEntry[]> {
  const raw = await repo.git.raw(['diff', '--name-status', '-M', '-z', from, to])
  // -> `-z` because a path may contain anything at all, newlines included, and the fields are then
  //    NUL-separated: `status NUL path` for most, `Rxxx NUL old NUL new` for a rename
  const fields = raw.split('\0').filter((f) => f !== '')
  const entries: DiffEntry[] = []
  for (let i = 0; i < fields.length;) {
    const status = fields[i++]
    if (status.startsWith('R') || status.startsWith('C')) {
      const previous = fields[i++]
      const current = fields[i++]
      if (!current) {
        break
      }
      const segments = current.split('/')
      const previousSegments = previous.split('/')
      if (isIgnoredPath(previousSegments)) {
        if (!isIgnoredPath(segments)) {
          entries.push({ status: 'A', segments })
        }
      } else if (isIgnoredPath(segments)) {
        entries.push({ status: 'D', segments: previousSegments })
      } else {
        entries.push({ status: 'R', segments, previousSegments })
      }
      continue
    }
    const file = fields[i++]
    if (!file) {
      break
    }
    const segments = file.split('/')
    if (!isIgnoredPath(segments)) {
      entries.push({ status: status[0], segments })
    }
  }
  return entries
}

/**
 * Take a path the repository no longer has out of the wiki.
 *
 * The half of a pull that `importTree` cannot do, and the one that makes the remote authoritative
 * rather than merely a source: a commit somebody pushed that deletes a file deletes the page or the
 * asset here too.
 *
 * Which of the two it was has to be worked out from the tree rather than from the file, since the
 * file is exactly what is no longer there. A page is filed under its editor's extension and addressed
 * without one, so the stem is looked up first and only counts as the page if the page's own stored
 * file name is the one that went — `readme.pdf` disappearing is not the markdown page `readme`.
 *
 * @returns What was deleted, for the report
 */
async function removeFromWiki(
  target: StorageTarget,
  segments: string[],
  actorId: string
): Promise<'page' | 'asset' | null> {
  const stored = WIKI.models.storage.parseStoredPath(target.siteId, segments)
  if (!stored) {
    return null
  }
  const rest = [...stored.segments]
  const fileName = rest.pop()!
  // -> Where the import filed it, which for `img_2/` is the `img-2` folder
  const folderPath = await WIKI.models.tree.folderPathAsFiled({
    siteId: target.siteId,
    locale: stored.locale,
    path: rest.join('/')
  })
  const ext = path.extname(fileName).replace(/^\./, '').toLowerCase()
  const stem = fileName.slice(0, fileName.length - (ext ? ext.length + 1 : 0))

  // -> A root README is the home page, when the home page is in the format that README is: one in
  //    another format is filed under another name, and the README that went was never it. No asset is
  //    ever named `README` either — an asset's name is lowercase — so there is nothing else for it to
  //    have been.
  const readmeExt = rest.length === 0 ? readmeExtension(fileName) : null
  if (readmeExt && WIKI.models.storage.mapReadmeToHomeFor(target.siteId)) {
    const home = await WIKI.models.pages.getPage({
      siteId: target.siteId,
      hash: generatePathHash(HOME_PATH),
      locale: stored.locale
    })
    if (!home || pageFileExtension(home.contentType) !== readmeExt) {
      return null
    }
    await WIKI.models.pages.deletePage(target.siteId, home.id, {
      id: actorId,
      groupIds: [],
      permissions: ['manage:system']
    })
    return 'page'
  }

  if (stem) {
    const asPage = await WIKI.models.tree.getEntryAt({
      siteId: target.siteId,
      locale: stored.locale,
      parentPath: folderPath || null,
      fileName: stem
    })
    if (
      asPage?.type === 'page' &&
      (await WIKI.models.pages.storageFileNameOf(asPage.id)) === fileName
    ) {
      await WIKI.models.pages.deletePage(target.siteId, asPage.id, {
        id: actorId,
        groupIds: [],
        permissions: ['manage:system']
      })
      return 'page'
    }
  }

  const asAsset = await WIKI.models.tree.getEntryAt({
    siteId: target.siteId,
    locale: stored.locale,
    parentPath: folderPath || null,
    fileName
  })
  if (asAsset?.type === 'asset') {
    await WIKI.models.assets.deleteAsset(target.siteId, asAsset.id, actorId)
    return 'asset'
  }
  return null
}

/** Every file this target should be holding, written into the working copy. */
async function writeEverything(
  repo: Repo,
  target: StorageTarget
): Promise<{ pages: number; assets: number; unstored: number; unreadable: number }> {
  const counts = { pages: 0, assets: 0, unstored: 0, unreadable: 0 }

  for (const asset of await WIKI.models.assets.listStoredAssets(target.siteId)) {
    const contentType = WIKI.models.storage.contentTypeFor(
      target.siteId,
      asset.kind,
      asset.fileSize
    )
    if (!target.contentTypes.activeTypes.includes(contentType)) {
      continue
    }
    const relPath = assetRelPath(target, asset)
    if (!relPath) {
      counts.unstored++
      continue
    }
    const data = await WIKI.models.storage.getAsset(asset)
    if (!data) {
      counts.unreadable++
      continue
    }
    const filePath = absPathIn(repo.root, relPath)
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    await fs.writeFile(filePath, data)
    counts.assets++
  }

  if (target.contentTypes.activeTypes.includes('pages')) {
    for (const { ref, content } of await WIKI.models.pages.listForStorage(target.siteId)) {
      const relPath = await matchStoredReadme(
        target,
        pageRelPath(target, ref),
        existsUnder(repo.root)
      )
      if (!relPath) {
        counts.unstored++
        continue
      }
      const filePath = absPathIn(repo.root, relPath)
      await fs.mkdir(path.dirname(filePath), { recursive: true })
      await fs.writeFile(filePath, serializePage(ref, content))
      counts.pages++
    }
  }

  return counts
}

/** What an import run did, in words. */
function describeImport(summary: ImportSummary | null): string {
  if (!summary) {
    return 'There was nothing to import.'
  }
  const parts = []
  if (summary.pages > 0 || summary.assets > 0) {
    parts.push(`Imported ${summary.pages} page(s) and ${summary.assets} asset(s).`)
  } else {
    parts.push('There was nothing to import.')
  }
  if (summary.skipped > 0) {
    parts.push(`${summary.skipped} could not replace what is at their path and were left alone.`)
  }
  if (summary.failed > 0) {
    parts.push(`${summary.failed} could not be imported - see the server log.`)
  }
  return parts.join(' ')
}

/**
 * Queue a move, or the delete a move amounts to when the site's layout has nowhere to put it now.
 */
async function queueMove(
  target: StorageTarget,
  kind: 'page' | 'asset',
  from: { path: string | null; label: string },
  to: { path: string | null; label: string },
  actorId?: string
): Promise<void> {
  if (!from.path || from.path === to.path) {
    return
  }
  await WIKI.models.storage.queueChange(
    target,
    to.path
      ? {
          kind,
          op: 'move',
          path: to.path,
          previousPath: from.path,
          label: to.label,
          previousLabel: from.label,
          actorId
        }
      : { kind, op: 'delete', path: from.path, label: from.label, actorId }
  )
}

/**
 * Git storage module
 *
 * Keeps the site's content as a git repository: the same tree the local disk target writes, committed
 * as it changes and synchronized with a remote. What that buys over the disk target is history — every
 * edit is a commit by the person who made it, so the repository is a record of the wiki and not only a
 * copy of it — and a second place the content lives that is not this machine.
 *
 * The layout, the front matter and what makes a file a page are all `helpers/storageFiles.ts`, shared
 * with the disk target. This module is what git adds on top: a commit per change, and a sync.
 *
 * **The working copy is a cache.** It is a directory on whichever pod happens to be running, and an
 * HA set has one per pod — none of them on a volume the others can see, and perhaps none on a volume
 * at all. So nothing is kept only there. A change made in the wiki is queued in the database
 * (`storageOutbox`) by the instance that made it, and the commit the wiki and the remote last agreed on
 * is recorded there too (`storageSyncState`). A sync, on whichever instance runs it, puts its own
 * working copy at that commit, replays the queue on top as one commit per change, and publishes. Two
 * instances never sync the same target at once (`exclusive`), and an instance whose copy is empty,
 * stale or wedged simply rebuilds it.
 *
 * **Nothing waits on git but the sync.** A page save is a row inserted; the commit, the push and the
 * pull all happen in `sync`, which the scheduler runs every few minutes and an administrator can run on
 * demand. An unreachable remote cannot make the wiki slow to edit, or fail an upload.
 *
 * **A pull is authoritative.** What it brings in is applied to the wiki, replacing what is there — and
 * a commit that deleted a file deletes the page or the asset here too, which is the whole point of
 * pointing a wiki at a repository other people push to. It also means push access to the remote is
 * effectively write access to the wiki, which is worth knowing before configuring one. It is also how
 * a file that changed on both sides is settled: the remote wins it, since nobody is here to be asked.
 * And it is applied once: the diff is taken from the commit last agreed on, which every instance
 * reads from the same row.
 */
const gitStorage: StorageModule = {
  canStore(target, ref) {
    return (
      acceptsWrites(target) && WIKI.models.storage.pathPrefixFor(target.siteId, ref.locale) !== null
    )
  },

  async putAsset(target, ref, data) {
    const relPath = assetRelPath(target, ref)
    if (!relPath) {
      throw new Error(
        `(STORAGE/GIT) ${target.title} has no path for ${ref.locale} content, so ${ref.fileName} cannot be stored there.`
      )
    }
    await WIKI.models.storage.queueChange(target, {
      kind: 'asset',
      op: 'put',
      path: relPath,
      label: assetLabel(ref),
      data,
      actorId: ref.actorId
    })
  },

  /**
   * The bytes of an asset, from the queue if they have not been published yet and from the commit
   * last synced if they have.
   *
   * An asset whose only home is this target has its bytes in the queue until a sync has pushed them,
   * and it may have been moved since — which queues no bytes of its own — so a move is followed back
   * to wherever the file was before it.
   */
  async getAsset(target, ref) {
    let relPath = assetRelPath(target, ref)
    if (!relPath) {
      return null
    }
    let beforeId: number | undefined
    for (let hop = 0; hop < MAX_MOVE_HOPS; hop++) {
      const change = await WIKI.models.storage.latestQueuedAt(target, relPath, beforeId)
      if (!change) {
        break
      }
      if (change.op === 'put') {
        return WIKI.models.storage.queuedData(change.id)
      }
      if (change.op === 'delete' || !change.previousPath) {
        return null
      }
      relPath = change.previousPath
      beforeId = change.id
    }
    const commit = await syncedCommit(target)
    return commit ? readBlob(target, commit, relPath) : null
  },

  async deleteAsset(target, ref) {
    const relPath = assetRelPath(target, ref)
    if (!relPath || !acceptsWrites(target)) {
      return
    }
    await WIKI.models.storage.queueChange(target, {
      kind: 'asset',
      op: 'delete',
      path: relPath,
      label: assetLabel(ref),
      actorId: ref.actorId
    })
  },

  async moveAsset(target, ref, previous) {
    if (!acceptsWrites(target)) {
      return
    }
    await queueMove(
      target,
      'asset',
      {
        path: assetRelPath(target, { ...ref, ...previous }),
        label: assetLabel({ ...ref, ...previous })
      },
      { path: assetRelPath(target, ref), label: assetLabel(ref) },
      ref.actorId
    )
  },

  async putPage(target, ref, page) {
    const relPath = pageRelPath(target, ref)
    if (!relPath || !acceptsWrites(target)) {
      return
    }
    await WIKI.models.storage.queueChange(target, {
      kind: 'page',
      op: 'put',
      path: relPath,
      label: pageLabel(ref),
      message: ref.reason,
      data: Buffer.from(serializePage(ref, page), 'utf8'),
      actorId: ref.actorId
    })
  },

  async deletePage(target, ref) {
    const relPath = pageRelPath(target, ref)
    if (!relPath || !acceptsWrites(target)) {
      return
    }
    await WIKI.models.storage.queueChange(target, {
      kind: 'page',
      op: 'delete',
      path: relPath,
      label: pageLabel(ref),
      actorId: ref.actorId
    })
  },

  async movePage(target, ref, previous) {
    if (!acceptsWrites(target)) {
      return
    }
    await queueMove(
      target,
      'page',
      {
        path: pageRelPath(target, { ...ref, ...previous }),
        label: pageLabel({ ...ref, ...previous })
      },
      { path: pageRelPath(target, ref), label: pageLabel(ref) },
      ref.actorId
    )
  },

  /**
   * Publish what the wiki has queued, and apply what the remote has that the wiki has not.
   *
   * The direction is the target's `syncMode`: `push` never takes anything in and force-pushes, so the
   * wiki wins; `pull` never sends anything, so the remote does; `sync` does both, rebasing the wiki's
   * commits on top of what it fetched — and resolving whatever that conflicts on rather than stopping
   * half way through it. See `rebaseOnto`.
   */
  async sync(target: StorageTarget, actorId: string): Promise<string> {
    return exclusive(
      target,
      'Another instance is syncing this target right now; what the wiki has queued will be published by that sync or the next one.',
      (repo) => publish(repo, target, actorId)
    )
  },

  /**
   * Write and commit everything this target should be holding but has never been given, then sync.
   *
   * The way in for content that predates the target: a wiki that ran for a year before git was
   * enabled has a repository with nothing in it, and nothing in the ordinary course of things ever
   * goes back for those pages. One commit, by the administrator who asked for it, since it is their
   * action and not a hundred authors' edits — made as part of a sync, since a commit made anywhere
   * else would be in one pod's working copy and nowhere else.
   */
  async syncUntracked(target: StorageTarget, actorId: string): Promise<string> {
    if (!acceptsWrites(target)) {
      return 'This target is set to Pull only, so nothing the wiki holds is written to the repository.'
    }
    return exclusive(
      target,
      'Another instance is syncing this target right now. Try again once it has finished.',
      (repo) => publish(repo, target, actorId, { addUntracked: true })
    )
  },

  /**
   * Take everything the repository holds into the wiki, whatever the last commit did.
   *
   * For a repository that already had content before this target existed: the sync only ever applies
   * what changed between two commits, and the first sync applies nothing at all, so a repository with
   * a thousand files in it has none of them in the wiki. The repository wins every collision,
   * consistent with what a pull does — except over a file the wiki has changed since and not yet
   * published, which is newer here than there.
   *
   * Read out of the commit last synced rather than off the working tree, which on this instance may be
   * anything from empty to part way through the next sync.
   */
  async importAll(target: StorageTarget, actorId: string): Promise<string> {
    return withRepo(target, async (repo) => {
      const commit = await syncedCommit(target)
      if (!commit) {
        return 'This target has not synced with its repository yet, so there is nothing to import. Run a Force Sync first.'
      }
      if (!(await hasCommit(repo, commit)) && target.config.repoUrl) {
        await fetchRemote(repo, target)
      }
      const unpublished = new Set(
        (await WIKI.models.storage.queuedChanges(target)).flatMap((change) =>
          change.previousPath ? [change.path, change.previousPath] : [change.path]
        )
      )
      const files: StoredFile[] = (
        await repo.git.raw(['ls-tree', '-r', '-z', '--name-only', commit])
      )
        .split('\0')
        .filter((relPath) => relPath !== '' && !unpublished.has(relPath))
        .map((relPath) => ({ filePath: relPath, segments: relPath.split('/') }))
        .filter(({ segments }) => !isIgnoredPath(segments))
      return describeImport(
        await importTree({
          target,
          root: repo.root,
          actorId,
          overwrite: true,
          files,
          readFile: async (relPath) =>
            (await repo.git.binaryCatFile(['blob', `${commit}:${relPath}`])) as Buffer
        })
      )
    })
  },

  /** Trust whichever host key the server presents next. */
  async forgetHostKey(target: StorageTarget): Promise<string> {
    return WIKI.models.storage.forgetHostKey(target)
  },

  /**
   * Throw this instance's working copy away.
   *
   * Nothing is lost by it when there is a remote: what has not been published is in the queue, and the
   * next sync on this instance builds the working copy again from the remote. It is for a copy git can
   * no longer make sense of at all — and is about the instance that answered the request, which in an
   * HA set is whichever one the load balancer picked.
   */
  async purge(target: StorageTarget): Promise<string> {
    const root = repoDir(target)
    return withRepo(target, async () => {
      WIKI.logger.info(`(STORAGE/GIT) Purging the working copy at ${root}...`)
      await fs.rm(root, { recursive: true, force: true })
      // -> Dropped rather than reused: it holds a SimpleGit bound to a directory that no longer
      //    exists, and the next operation is what sets the replacement up
      repos.delete(target.id)
      return target.config.repoUrl
        ? "This instance's working copy has been removed. The next sync here takes it again from the remote, with the changes the wiki has queued on top."
        : 'The local repository has been emptied, history and all. It will be initialized again on the next sync.'
    })
  }
}

/**
 * One sync, on this instance's working copy, with no other instance syncing the same target.
 *
 * In order: put the working copy at the commit last agreed on, commit the queue on top, settle with
 * the remote's branch (rebase, or force, or neither, by mode), push, apply what the remote brought,
 * and only then drop what was published from the queue and record the new commit — both at once. An
 * instance that dies anywhere before that last step leaves the queue and the record as they were, so
 * the next sync, on whichever instance, does it all again: the commits it replays are already on the
 * remote and the rebase drops them as such, and the changes it applies are applied the same way twice.
 *
 * **The first sync with a remote applies nothing.** With no commit agreed on yet — a new target, one
 * pointed at another repository or branch, or one whose commit the remote no longer has because
 * somebody rewrote its history — the remote's branch is taken up as it is and the queue committed on
 * top. There is nothing to diff it against, and a scheduled job that started rewriting pages out of a
 * repository it had only just been introduced to would be a surprise, most of all where the wiki had
 * deleted them on purpose. Import Everything is what takes the repository's content in.
 */
async function publish(
  repo: Repo,
  target: StorageTarget,
  actorId: string,
  { addUntracked = false }: { addUntracked?: boolean } = {}
): Promise<string> {
  const mode = modeOf(target)
  const branch = branchOf(target)
  const remote = target.config.repoUrl || ''
  const known = await syncedCommit(target)
  const queue = await WIKI.models.storage.queuedChanges(target)
  const toReplay = acceptsWrites(target) ? settledChanges(queue) : []
  const parts: string[] = []
  // -> Pushed rather than unshifted, so it follows whichever summary the sync opens with below
  if (acceptsWrites(target) && toReplay.length < queue.length) {
    parts.push(
      `${queue.length - toReplay.length} queued change(s) were left for a later sync, behind a batch of changes that is still being made, so that the batch is published as one commit.`
    )
  }

  if (!remote) {
    const base =
      known && (await hasCommit(repo, known))
        ? known
        : await resolveRef(repo, `refs/heads/${branch}`)
    await checkoutAt(repo, branch, base)
    const published = await replay(repo, target, toReplay)
    if (addUntracked) {
      parts.push(await commitUntracked(repo, target, actorId))
    }
    const head = await resolveRef(repo, 'HEAD')
    await WIKI.models.storage.settleSync(target, {
      published,
      state: head ? { remote, branch, commit: head } : null
    })
    parts.unshift(
      `No repository URI is configured, so the repository is this instance's alone: ${published.length} queued change(s) were committed to it and nothing was pushed.`
    )
    return parts.join(' ')
  }

  const remoteHead = await fetchRemote(repo, target)
  const base = known && (await hasCommit(repo, known)) ? known : remoteHead
  const attaching = base !== null && base !== known
  await checkoutAt(repo, branch, base)

  const published = await replay(repo, target, toReplay)
  if (addUntracked) {
    parts.push(await commitUntracked(repo, target, actorId))
  }
  const before = await resolveRef(repo, 'HEAD')

  let conflicted: string[] = []
  if (mode === 'sync' && remoteHead && base && base !== remoteHead) {
    WIKI.logger.info(`(STORAGE/GIT) Rebasing onto origin/${branch}...`)
    conflicted = await rebaseOnto(repo, branch, base)
  } else if (mode === 'pull' && remoteHead && base !== remoteHead) {
    await checkoutAt(repo, branch, remoteHead)
  }
  const head = await resolveRef(repo, 'HEAD')

  if (mode !== 'pull' && head && head !== remoteHead) {
    WIKI.logger.info(`(STORAGE/GIT) Pushing to origin/${branch}...`)
    // -> `--force` only in push mode, which is the mode that says the wiki is the authority. A full
    //    refspec rather than the bare name, so that nothing about the name is left to git to resolve
    //    or to read as an option
    await repo.git.raw([
      'push',
      '--signed=if-asked',
      ...(mode === 'push' ? ['--force'] : []),
      'origin',
      `refs/heads/${branch}:refs/heads/${branch}`
    ])
  }

  const changes =
    !attaching && mode !== 'push' && before && head && before !== head
      ? await changedPaths(repo, before, head)
      : []

  // -> What is still queued and was not replayed: changes made in the wiki while this ran, in any mode
  //    but Pull only, and changes made before a target was switched to it, in that one
  const replayed = new Set(published)
  const pending = (await WIKI.models.storage.queuedChanges(target)).filter(
    (change) => !replayed.has(change.id)
  )
  // -> A home page's README is queued as `README.md` whatever the repository calls it, so a change to
  //    any of its names on the remote is a change to the same file
  const touched = (change: StorageQueuedChange) =>
    (change.previousPath ? [change.path, change.previousPath] : [change.path]).flatMap((relPath) =>
      readmeVariants(target, relPath)
    )
  const discarded: number[] = []
  let held = new Set<string>()
  if (mode === 'pull') {
    // -> The remote is the only author in this mode, so a queued change to a file it has changed since
    //    is overruled rather than held on to until the mode changes back
    const incoming = new Set(
      changes.flatMap((change) =>
        [change.segments, change.previousSegments].flatMap((s) => (s ? [s.join('/')] : []))
      )
    )
    for (const change of pending) {
      if (touched(change).some((relPath) => incoming.has(relPath))) {
        discarded.push(change.id)
      }
    }
  } else {
    // -> Newer than anything the remote has, so the wiki keeps them and the next sync publishes them
    held = new Set(pending.flatMap(touched))
  }

  if (attaching) {
    parts.unshift(
      `This target had no commit agreed with origin/${branch} - it has not synced with it before, or the remote's history was rewritten since - so the remote's branch was taken up as it stands${published.length > 0 ? ` and ${published.length} queued change(s) committed on top of it` : ''}. Nothing in the wiki itself was changed: run Import Everything if the repository holds content this wiki does not.`
    )
  } else if (changes.length > 0) {
    parts.unshift(await applyIncoming(repo, target, changes, held, actorId))
  } else if (mode === 'push') {
    parts.unshift(`Pushed ${published.length} queued change(s) to the remote.`)
  } else if (!remoteHead) {
    parts.unshift(
      mode === 'pull'
        ? 'Synced. The remote does not have this branch yet, so there was nothing to pull.'
        : `Synced. The remote did not have this branch yet, and ${published.length} queued change(s) created it.`
    )
  } else {
    parts.unshift(
      `Synced. Nothing had changed on the remote${mode === 'pull' ? '' : `, and ${published.length} queued change(s) were published`}.`
    )
  }
  if (conflicted.length > 0) {
    parts.push(
      `${conflicted.length} file(s) had changed both here and on the remote, and the remote's version won. A page it replaced keeps its previous version in its history; a file has none.`
    )
  }

  await WIKI.models.storage.settleSync(target, {
    published: [...published, ...discarded],
    state: head ? { remote, branch, commit: head } : null
  })
  return parts.join(' ')
}

/**
 * Write everything this target should be holding into the working copy, and commit what was missing.
 */
async function commitUntracked(
  repo: Repo,
  target: StorageTarget,
  actorId: string
): Promise<string> {
  const counts = await writeEverything(repo, target)
  await repo.git.add(['-A', '--', '.'])
  const committed = await commitPaths(repo, target, ['.'], 'docs: add all untracked content', {
    actorId
  })
  WIKI.logger.info(
    `(STORAGE/GIT) Wrote ${counts.pages} page(s) and ${counts.assets} asset(s) to ${repo.root} [ OK ]`
  )
  const parts = [
    committed
      ? `Committed the untracked part of ${counts.pages} page(s) and ${counts.assets} asset(s).`
      : `Wrote ${counts.pages} page(s) and ${counts.assets} asset(s); all of it was already tracked.`
  ]
  if (counts.unreadable > 0) {
    parts.push(`${counts.unreadable} asset(s) could not be read and were skipped.`)
  }
  if (counts.unstored > 0) {
    const { primaryLocale } = WIKI.models.storage.pathLayoutFor(target.siteId)
    parts.push(
      `${counts.unstored} item(s) are not in the ${primaryLocale} locale, which is the only one this site stores.`
    )
  }
  return parts.join(' ')
}

/**
 * Apply what the remote changed to the wiki.
 *
 * A file that arrived or changed is imported with the repository winning; one that went is deleted. A
 * rename is both, in that order, which is what moves a page rather than losing its history to a
 * delete and a create.
 *
 * @param held Paths the wiki changed while the sync ran. The wiki's version is the newer one, and the
 *   next sync publishes it over the remote's, so the remote's is not applied over it in the meantime.
 */
async function applyIncoming(
  repo: Repo,
  target: StorageTarget,
  changes: DiffEntry[],
  held: Set<string>,
  actorId: string
): Promise<string> {
  const files: StoredFile[] = []
  const removals: string[][] = []
  let heldBack = 0
  for (const change of changes) {
    const paths = [change.segments, change.previousSegments].flatMap((s) =>
      s ? [s.join('/')] : []
    )
    if (paths.some((relPath) => held.has(relPath))) {
      heldBack++
      continue
    }
    if (change.status === 'D') {
      removals.push(change.segments)
      continue
    }
    if (change.status === 'R' && change.previousSegments) {
      removals.push(change.previousSegments)
    }
    files.push({
      filePath: absPathIn(repo.root, change.segments.join('/')),
      segments: change.segments
    })
  }

  const summary = await importTree({
    target,
    root: repo.root,
    actorId,
    overwrite: true,
    files
  })

  let deletedPages = 0
  let deletedAssets = 0
  for (const segments of removals) {
    try {
      // -> Not queued back for this target: the file is already gone from the repository
      const removed = await WIKI.models.storage.importingFrom(target, () =>
        removeFromWiki(target, segments, actorId)
      )
      if (removed === 'page') {
        deletedPages++
      } else if (removed === 'asset') {
        deletedAssets++
      }
    } catch (err: any) {
      // -> One entry the wiki could not let go of must not stop the rest of the commit being applied
      WIKI.logger.warn(`(STORAGE/GIT) Could not delete ${segments.join('/')} [ SKIPPED ]`)
      WIKI.logger.warn(`(STORAGE/GIT) ${err.message}`)
    }
  }

  const parts = ['Synced.']
  if (summary && (summary.pages > 0 || summary.assets > 0)) {
    parts.push(`Took in ${summary.pages} page(s) and ${summary.assets} asset(s).`)
  }
  if (deletedPages > 0 || deletedAssets > 0) {
    parts.push(`Deleted ${deletedPages} page(s) and ${deletedAssets} asset(s) the remote removed.`)
  }
  if (summary && summary.failed > 0) {
    parts.push(`${summary.failed} could not be imported - see the server log.`)
  }
  if (heldBack > 0) {
    parts.push(
      `${heldBack} file(s) the remote changed were changed in the wiki too while this ran; the wiki's version is published next.`
    )
  }
  if (parts.length === 1) {
    parts.push('Nothing the remote changed affected this wiki.')
  }
  return parts.join(' ')
}

export default gitStorage
