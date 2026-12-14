/**
 * How a storage target reaches a host it was given — an S3 endpoint, an SFTP server, a git remote —
 * without being talked into reaching the wrong one.
 *
 * Whoever holds `manage:storage` types the host, so where it leads is ruled on by the storage
 * settings under Admin → Security, which take `manage:system` (`security.storagePolicy`): a cloud
 * metadata service never, this machine and private networks only while the operator allows them. See
 * `storageAddressRefusal` for the classes.
 *
 * The check is made on the address CONNECTED to, never on a name looked up beforehand: a name that
 * answers with a public address when asked and a private one a moment later (DNS rebinding) would
 * otherwise walk through. So an HTTP client is given `storageLookup` to resolve through, and a client
 * that cannot be (ssh, git) is given the checked address itself by `resolveStorageHost`.
 *
 * A provider's own fixed host — AWS's S3 endpoints, Azure's `blob.core.windows.net`, Google's
 * `storage.googleapis.com` — is not checked: nobody chose it but the provider, and a private
 * endpoint (AWS PrivateLink, Azure Private Link) legitimately answers for it with a private address.
 */

import dns from 'node:dns/promises'
import { lookup as dnsLookup } from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import type { LookupFunction } from 'node:net'
import { storageAddressRefusal } from './network.ts'

/** The two settings a connection is ruled on. See `security.storagePolicy`. */
export interface StorageNetworkPolicy {
  allowPrivateNetworks: boolean
  allowLoopback: boolean
}

/** Why a host's addresses may not be connected to, or null when every one of them may. */
function refusalFor(
  host: string,
  addresses: string[],
  policy: StorageNetworkPolicy
): string | null {
  for (const address of addresses) {
    const subject = address === host ? address : `${host}, which resolves to ${address},`
    const refusal = storageAddressRefusal(address, policy, subject)
    if (refusal) {
      return refusal
    }
  }
  return null
}

/**
 * A resolver for `http.Agent` / `net.connect` that refuses a name when ANY of its addresses may not be
 * connected to — any, not all, since a connection may try whichever comes first.
 *
 * A literal IP never passes through a `lookup`, so whoever hands a URL to a client built on this has
 * to check a literal host with `checkStorageHostLiteral` first.
 */
export function storageLookup(policy: StorageNetworkPolicy): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) {
        callback(err, '')
        return
      }
      const refusal = refusalFor(
        hostname,
        addresses.map((entry) => entry.address),
        policy
      )
      if (refusal) {
        callback(new Error(refusal), '')
        return
      }
      if (options.all) {
        callback(null, addresses)
      } else {
        callback(null, addresses[0].address, addresses[0].family)
      }
    })
  }
}

/**
 * The refusal for a host that is an IP address literal (with or without IPv6 brackets), or null for
 * one that may be connected to — and for a name, which `storageLookup` rules on as it resolves.
 */
export function checkStorageHostLiteral(host: string, policy: StorageNetworkPolicy): string | null {
  const bare = host.replace(/^\[|\]$/g, '')
  return net.isIP(bare) ? refusalFor(bare, [bare], policy) : null
}

/**
 * HTTP and HTTPS agents whose every connection resolves through `storageLookup`.
 *
 * Keep-alive is fine here, unlike for `fetchPublic`: these agents belong to one client, and every
 * socket in their pool was opened through the same lookup.
 */
export function storageAgents(policy: StorageNetworkPolicy): {
  httpAgent: http.Agent
  httpsAgent: https.Agent
} {
  const lookup = storageLookup(policy)
  return {
    httpAgent: new http.Agent({ keepAlive: true, lookup }),
    httpsAgent: new https.Agent({ keepAlive: true, lookup })
  }
}

/**
 * Resolve a host, refuse it if any of its addresses may not be connected to, and answer the addresses
 * to connect to — for a client that does its own resolving (ssh, git, the SFTP library's socket), so
 * that it is handed the checked addresses rather than a name it would look up again.
 *
 * IPv4 first. A client given a name tries each of its addresses in turn, and one given an address
 * has no next one to fall back on; a client that can take only one (`-o HostName`, the SFTP socket)
 * takes the first, and a server listening on IPv4 alone — the usual case — is then still reached
 * through a name such as `localhost` that answers `::1` first.
 *
 * @returns Every address the host resolves to, at least one
 * @throws With the refusal, or the resolver's error
 */
export async function resolveStorageHost(
  host: string,
  policy: StorageNetworkPolicy
): Promise<string[]> {
  const bare = host.replace(/^\[|\]$/g, '')
  const addresses = net.isIP(bare)
    ? [bare]
    : (await dns.lookup(bare, { all: true, order: 'ipv4first' })).map((entry) => entry.address)
  if (addresses.length < 1) {
    throw new Error(`${host} does not resolve to any address.`)
  }
  const refusal = refusalFor(bare, addresses, policy)
  if (refusal) {
    throw new Error(refusal)
  }
  return addresses
}
