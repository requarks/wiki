/**
 * Where a request came from, as far as the network is concerned.
 *
 * The classes an operator picks from when deciding who may scrape without credentials. They are
 * about reachability, not identity: `local` is this machine, `private` is a network somebody had to
 * already be inside, and `external` is everything else — including anything unrecognisable, since
 * an address that cannot be placed must not land in the more permissive class.
 *
 * And the other direction: `isPublicAddress` is whether the wiki may connect somewhere a URL it did
 * not write pointed it at.
 */

import net from 'node:net'

export const CLIENT_IP_CLASSES = ['local', 'private', 'external'] as const
export type ClientIpClass = (typeof CLIENT_IP_CLASSES)[number]

/*
  `net.BlockList` rather than parsing addresses by hand: it takes CIDR subnets directly, and it
  matches an IPv4 rule against the IPv4-mapped IPv6 form of the same address (`::ffff:127.0.0.1`),
  which is what a dual-stack listener hands over for an IPv4 client. Verified, not assumed.
*/

const loopback = new net.BlockList()
loopback.addSubnet('127.0.0.0', 8)
loopback.addAddress('::1', 'ipv6')

const privateNetworks = new net.BlockList()
// -> RFC 1918
privateNetworks.addSubnet('10.0.0.0', 8)
privateNetworks.addSubnet('172.16.0.0', 12)
privateNetworks.addSubnet('192.168.0.0', 16)
// -> Link-local (RFC 3927 / RFC 4291): unroutable, so it is reached from the same segment only
privateNetworks.addSubnet('169.254.0.0', 16)
privateNetworks.addSubnet('fe80::', 10, 'ipv6')
// -> Unique local addresses (RFC 4193), the IPv6 equivalent of the RFC 1918 ranges
privateNetworks.addSubnet('fc00::', 7, 'ipv6')

/**
 * Which class an address falls in.
 *
 * Anything that is not an IP address at all — a unix socket, an empty value — is `external`: this
 * decides whether a request may skip authentication, so the unknown case has to be the strict one.
 *
 * Note that what an address MEANS depends on the `proxyTrust` security setting. With no proxy trusted, a wiki
 * behind a reverse proxy sees every request as coming from the proxy, so a scrape from the far side
 * of the internet reads as whatever the proxy's own address is.
 */
export function classifyClientIp(ip: string | null | undefined): ClientIpClass {
  if (!ip) {
    return 'external'
  }
  const type = net.isIPv6(ip) ? 'ipv6' : net.isIPv4(ip) ? 'ipv4' : null
  if (!type) {
    return 'external'
  }
  if (loopback.check(ip, type)) {
    return 'local'
  }
  if (privateNetworks.check(ip, type)) {
    return 'private'
  }
  return 'external'
}

/*
  Everything the wiki must not be talked into connecting to on somebody else's say-so: the ranges
  IANA marks as not globally reachable, which is wider than `local` + `private` above. Those answer
  where a CLIENT is, and a client never arrives from 0.0.0.0 or a multicast group; a URL can name
  either.
*/
const nonPublic = new net.BlockList()
// -> "This network": 0.0.0.0 is connected to as the local host on Linux
nonPublic.addSubnet('0.0.0.0', 8)
nonPublic.addSubnet('10.0.0.0', 8)
// -> Carrier-grade NAT (RFC 6598), which is also where some clouds put their internal services
nonPublic.addSubnet('100.64.0.0', 10)
nonPublic.addSubnet('127.0.0.0', 8)
nonPublic.addSubnet('169.254.0.0', 16)
nonPublic.addSubnet('172.16.0.0', 12)
nonPublic.addSubnet('192.0.0.0', 24)
nonPublic.addSubnet('192.0.2.0', 24)
nonPublic.addSubnet('192.168.0.0', 16)
nonPublic.addSubnet('198.18.0.0', 15)
nonPublic.addSubnet('198.51.100.0', 24)
nonPublic.addSubnet('203.0.113.0', 24)
// -> Multicast, and the reserved block above it up to and including the broadcast address
nonPublic.addSubnet('224.0.0.0', 3)
// -> Unspecified, loopback and the deprecated IPv4-compatible form, which embeds any IPv4 address
nonPublic.addSubnet('::', 96, 'ipv6')
// -> NAT64 (RFC 6052 / RFC 8215), 6to4 and Teredo: each reaches an IPv4 address it embeds, and that
//    address can be any of the above
nonPublic.addSubnet('64:ff9b::', 96, 'ipv6')
nonPublic.addSubnet('64:ff9b:1::', 48, 'ipv6')
nonPublic.addSubnet('2001::', 32, 'ipv6')
nonPublic.addSubnet('2002::', 16, 'ipv6')
nonPublic.addSubnet('2001:db8::', 32, 'ipv6')
nonPublic.addSubnet('fc00::', 7, 'ipv6')
// -> Link-local, and the site-local block it replaced (RFC 3879)
nonPublic.addSubnet('fe80::', 9, 'ipv6')
nonPublic.addSubnet('ff00::', 8, 'ipv6')

/**
 * Whether an address is on the public internet, and so one the wiki may connect to because a URL
 * somebody else wrote pointed there.
 *
 * Anything that is not an IP address at all is not public: this is asked before connecting, so the
 * case that cannot be placed has to be the refused one. IPv4-mapped IPv6 addresses are judged as the
 * IPv4 address they carry.
 */
export function isPublicAddress(ip: string): boolean {
  const type = net.isIPv6(ip) ? 'ipv6' : net.isIPv4(ip) ? 'ipv4' : null
  if (!type) {
    return false
  }
  return !nonPublic.check(ip, type)
}

/*
  What an outbound connection an administrator configured — a storage target, a webhook — is never
  allowed to reach, regardless of what the settings say: the services a cloud answers a machine's own
  questions on — its credentials above all. Each is reached over plain HTTP from inside the instance,
  so a connection aimed at one with a path of the attacker's choosing (an S3 endpoint, an SFTP host, a
  git remote, a webhook URL) would hand back the machine's role.
*/
const metadataServices = new net.BlockList()
// -> Link-local, which is where nearly every cloud puts it: AWS, GCP, Azure, Oracle, DigitalOcean and
//    OpenStack at 169.254.169.254, the AWS container and EKS Pod Identity credential endpoints at
//    169.254.170.2 and .23. Nobody serves storage from link-local, so the whole range goes
metadataServices.addSubnet('169.254.0.0', 16)
metadataServices.addSubnet('fe80::', 10, 'ipv6')
// -> AWS's IPv6 instance metadata and EKS Pod Identity endpoints, inside the unique local range
metadataServices.addAddress('fd00:ec2::254', 'ipv6')
metadataServices.addAddress('fd00:ec2::23', 'ipv6')
// -> Alibaba Cloud, inside the carrier-grade NAT range
metadataServices.addAddress('100.100.100.200')
// -> Azure's WireServer, which hands a VM its extensions and certificates, at a public address
metadataServices.addAddress('168.63.129.16')
// -> Oracle Cloud's legacy metadata address
metadataServices.addAddress('192.0.0.192')

const loopbackOrUnspecified = new net.BlockList()
loopbackOrUnspecified.addSubnet('127.0.0.0', 8)
// -> "This network", connected to as the local host on Linux
loopbackOrUnspecified.addSubnet('0.0.0.0', 8)
loopbackOrUnspecified.addAddress('::1', 'ipv6')
loopbackOrUnspecified.addAddress('::', 'ipv6')

/**
 * The eight 16-bit groups of an IPv6 address, zone dropped, or null when it is not one. Written out
 * by hand because nothing in node expands `::` or a trailing dotted quad.
 */
function ipv6Groups(ip: string): number[] | null {
  let text = ip.split('%')[0]
  if (!net.isIPv6(text)) {
    return null
  }
  const quad = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text)
  if (quad) {
    const [a, b, c, d] = quad.slice(1).map(Number)
    text = `${text.slice(0, quad.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const halves = text.split('::')
  const head = halves[0] ? halves[0].split(':') : []
  const tail = halves.length > 1 && halves[1] ? halves[1].split(':') : []
  const fill = halves.length > 1 ? Array(8 - head.length - tail.length).fill('0') : []
  const groups = [...head, ...fill, ...tail].map((group) => Number.parseInt(group, 16))
  return groups.length === 8 && groups.every((group) => Number.isInteger(group)) ? groups : null
}

/**
 * The IPv4 address an IPv6 address stands for, where it stands for one: IPv4-mapped (`::ffff:a.b.c.d`),
 * the deprecated IPv4-compatible form (`::a.b.c.d`), NAT64 (`64:ff9b::/96`) and 6to4 (`2002::/16`).
 * Each reaches that IPv4 address, so it is judged as that address — `64:ff9b::a9fe:a9fe` is the
 * metadata service as surely as `169.254.169.254` is.
 */
function embeddedIpv4(ip: string): string | null {
  const g = ipv6Groups(ip)
  if (!g) {
    return null
  }
  const quad = (hi: number, lo: number) => `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`
  const zeroTo = (end: number) => g.slice(0, end).every((group) => group === 0)
  if (zeroTo(5) && g[5] === 0xffff) {
    return quad(g[6], g[7])
  }
  // -> `::` and `::1` are themselves, not 0.0.0.0 and 0.0.0.1
  if (zeroTo(6) && (g[6] !== 0 || g[7] > 1)) {
    return quad(g[6], g[7])
  }
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((group) => group === 0)) {
    return quad(g[6], g[7])
  }
  if (g[0] === 0x2002) {
    return quad(g[1], g[2])
  }
  return null
}

/**
 * What a limit on a client counts, for the address it came from.
 *
 * An IPv4 address as it is. An IPv6 one as its /64: that is the least a single customer is given, so
 * counting each address of it separately hands out a fresh limit for every address they care to use.
 * An IPv6 address that stands for an IPv4 one is counted as that — above all the IPv4-mapped form a
 * dual-stack listener reports IPv4 clients in, which all share one /64.
 *
 * For keys only. What is recorded or matched against a list stays the address itself.
 */
export function rateLimitAddress(ip: string): string {
  if (!net.isIPv6(ip)) {
    return ip
  }
  const embedded = embeddedIpv4(ip)
  if (embedded) {
    return embedded
  }
  const network = ipv6Groups(ip)!.slice(0, 4)
  return `${network.map((group) => group.toString(16)).join(':')}::/64`
}

/**
 * Where an address the wiki is about to connect to on an administrator's say-so leads — a storage
 * target's host, a webhook's URL — for the settings governing that feature to rule on
 * (`storageAddressRefusal`, and `addressRefusal` in `models/hooks.ts`):
 *
 * - `metadata`: a cloud metadata service, never reachable. Also anything that is not an IP address
 *   at all, since this is asked before connecting and the case that cannot be placed has to be the
 *   refused one.
 * - `loopback`: this machine — `127.0.0.0/8`, `::1`, and `0.0.0.0` / `::`, which connect to it.
 * - `private`: any other address that is not on the public internet (`isPublicAddress`): RFC 1918,
 *   CGNAT, unique local IPv6, and the reserved ranges, which are as much somebody's internal network.
 * - `public`: everything else.
 *
 * An IPv6 address carrying an IPv4 one is judged as the IPv4 address (`embeddedIpv4`).
 */
export type OutboundAddressClass = 'public' | 'private' | 'loopback' | 'metadata'

export function classifyOutboundAddress(ip: string): OutboundAddressClass {
  const embedded = embeddedIpv4(ip)
  if (embedded) {
    return classifyOutboundAddress(embedded)
  }
  const address = ip.split('%')[0]
  const type = net.isIPv6(address) ? 'ipv6' : net.isIPv4(address) ? 'ipv4' : null
  if (!type) {
    return 'metadata'
  }
  if (metadataServices.check(address, type)) {
    return 'metadata'
  }
  if (loopbackOrUnspecified.check(address, type)) {
    return 'loopback'
  }
  return isPublicAddress(address) ? 'public' : 'private'
}

/**
 * Why a storage target may not connect to an address, or null when it may — the storage settings
 * read against `classifyOutboundAddress`. Worded for the target's Status card, which is where a
 * refused connection is reported, so it names the setting that would allow it.
 *
 * @param subject What the sentence is about, when it is not the address itself — a host name and
 *   what it resolved to
 */
export function storageAddressRefusal(
  ip: string,
  policy: { allowPrivateNetworks: boolean; allowLoopback: boolean },
  subject: string = ip
): string | null {
  switch (classifyOutboundAddress(ip)) {
    case 'metadata':
      return `${subject} is a cloud metadata service address, which a storage target may never connect to.`
    case 'loopback':
      return policy.allowLoopback
        ? null
        : `${subject} is this server itself. A storage target may connect to it only while "Allow Loopback IPs as Targets" is on under Admin → Security → Outbound Access.`
    case 'private':
      return policy.allowPrivateNetworks
        ? null
        : `${subject} is a private network address. A storage target may connect to it only while "Allow Private IPs as Targets" is on under Admin → Security → Outbound Access.`
    default:
      return null
  }
}

/**
 * One entry of an operator-written address list: a single address or a CIDR subnet.
 *
 * Kept as the pieces `net.BlockList` needs rather than as the string, so that the thing which
 * validates an entry and the thing which matches against it cannot disagree about what it meant.
 */
export interface IpRange {
  address: string
  /** Absent for a single address, which is matched exactly. */
  prefix?: number
  family: 'ipv4' | 'ipv6'
}

/**
 * Read one entry of an address list.
 *
 * Accepts `203.0.113.4`, `203.0.113.0/24`, `2001:db8::1` and `2001:db8::/32`. Everything else is
 * rejected, including a prefix that is not a number or is wider than the family allows — an entry
 * that cannot be understood must not be quietly dropped from a list whose whole job is to say who
 * may through, in either direction: dropped from an allow list it locks somebody out, and the
 * operator has no way to see which entry did it.
 *
 * @returns The parsed range, or null when the entry is not one
 */
export function parseIpRange(entry: string): IpRange | null {
  const trimmed = entry.trim()
  if (trimmed.length < 1) {
    return null
  }
  const slash = trimmed.lastIndexOf('/')
  const address = slash === -1 ? trimmed : trimmed.slice(0, slash)
  const family = net.isIPv6(address) ? 'ipv6' : net.isIPv4(address) ? 'ipv4' : null
  if (!family) {
    return null
  }
  if (slash === -1) {
    return { address, family }
  }
  const raw = trimmed.slice(slash + 1)
  // -> `Number` rather than `parseInt`, which would read `24abc` as 24
  const prefix = /^\d+$/.test(raw) ? Number(raw) : Number.NaN
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > (family === 'ipv6' ? 128 : 32)) {
    return null
  }
  return { address, prefix, family }
}

/**
 * The compiled form of each list asked about, so that a per-request check is one `check()` call.
 *
 * Keyed on the entries themselves rather than invalidated by whoever writes the setting: a list
 * lives in a config blob that any instance may change, and a cache that has to be told is a cache
 * that will one day not be. Emptied once it holds more than a handful — there are only a couple of
 * such lists in the wiki, so anything past that is the old versions of lists that have since changed.
 */
const compiledLists = new Map<string, net.BlockList>()
const MAX_COMPILED_LISTS = 8

function compile(entries: readonly string[]): net.BlockList {
  const key = entries.join('\n')
  const cached = compiledLists.get(key)
  if (cached) {
    return cached
  }
  const list = new net.BlockList()
  for (const entry of entries) {
    const range = parseIpRange(entry)
    if (!range) {
      // -> Refused when it was saved; reaching here means it was written straight to the database
      WIKI.logger.warn(`Ignoring an unreadable address range in a configured list: ${entry}`)
      continue
    }
    if (range.prefix === undefined) {
      list.addAddress(range.address, range.family)
    } else {
      list.addSubnet(range.address, range.prefix, range.family)
    }
  }
  if (compiledLists.size >= MAX_COMPILED_LISTS) {
    compiledLists.clear()
  }
  compiledLists.set(key, list)
  return list
}

/**
 * Whether an address falls inside an operator-written list of ranges.
 *
 * An EMPTY list means no restriction and everything matches — the setting being unset cannot be the
 * setting being at its most restrictive, or turning a feature on would lock everybody out of it.
 * Anything that is not an IP address at all never matches a non-empty list, which is the strict
 * answer for the case that cannot be placed.
 */
export function matchesIpRanges(
  ip: string | null | undefined,
  entries: readonly string[]
): boolean {
  if (entries.length < 1) {
    return true
  }
  if (!ip) {
    return false
  }
  const family = net.isIPv6(ip) ? 'ipv6' : net.isIPv4(ip) ? 'ipv4' : null
  if (!family) {
    return false
  }
  return compile(entries).check(ip, family)
}

/**
 * The origin this instance can reach itself on, for a client running on the same machine — the
 * headless browser that renders pages, which has to load `/_render` from this server.
 *
 * It follows `bindIP` rather than assuming loopback, because a server bound to one interface or one
 * loopback address (a shared host that gives each tenant its own) does not answer on `127.0.0.1`.
 * The wildcard addresses are where that stops: they are what the server listens on, not somewhere
 * to connect to, and Chrome refuses to navigate to `0.0.0.0` outright, so they map to the loopback
 * of the same family. An empty value is Fastify's own default, `localhost`.
 */
export function selfOrigin(bindIP: string | null | undefined, port: number): string {
  const host = bindIP?.trim()
  if (!host || host === '0.0.0.0') {
    return `http://127.0.0.1:${port}`
  }
  if (host === '::' || host === '[::]') {
    return `http://[::1]:${port}`
  }
  if (net.isIPv6(host)) {
    return `http://[${host}]:${port}`
  }
  return `http://${host}:${port}`
}
