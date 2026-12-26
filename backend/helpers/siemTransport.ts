import dgram from 'node:dgram'
import { lookup as dnsLookup } from 'node:dns'
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import type { LookupFunction } from 'node:net'
import tls from 'node:tls'
import { classifyOutboundAddress } from './network.ts'

/**
 * How an event gets to a SIEM platform: an HTTP request, or a socket for the ones that take syslog.
 *
 * Private and loopback addresses are allowed, unlike for a webhook or a storage target. Those are
 * configured with a permission an administrator can hand out, and the settings opening them up take
 * `manage:system`; configuring this one takes `manage:system` to begin with, and a collector on the
 * internal network is the ordinary case. A cloud metadata service is refused all the same. For the
 * same reason a failure is reported as it happened, address included: nobody else reads it.
 */

/** How long a platform has to accept a batch, in milliseconds, connecting included. */
const TIMEOUT = 15_000

/** The most of a response that is read. Only ever used to say why something was refused. */
const MAX_RESPONSE_BYTES = 256 * 1024

/** How long a syslog server gets to close its side once everything has been written to it. */
const CLOSE_GRACE = 2000

function refuseMetadata(host: string, addresses: string[]): void {
  if (addresses.some((address) => classifyOutboundAddress(address) === 'metadata')) {
    throw new Error(
      `${host} leads to a cloud metadata service address, which events may never be sent to.`
    )
  }
}

/** Checked on the address connected to, so that a name cannot answer differently a moment later. */
const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) {
      callback(err, '')
      return
    }
    try {
      refuseMetadata(
        hostname,
        addresses.map((entry) => entry.address)
      )
    } catch (refusal: any) {
      callback(refusal, '')
      return
    }
    if (options.all) {
      callback(null, addresses)
    } else {
      callback(null, addresses[0].address, addresses[0].family)
    }
  })
}

/** A literal address never goes through a `lookup`, so it is checked before connecting instead. */
function checkLiteral(host: string): string {
  const bare = host.replace(/^\[|\]$/g, '')
  if (net.isIP(bare)) {
    refuseMetadata(bare, [bare])
  }
  return bare
}

export interface HttpResponse {
  statusCode: number
  body: string
}

/** POST a body and answer with whatever came back, whichever status it came with. */
export async function post(
  url: string,
  {
    headers = {},
    body,
    acceptUntrusted = false
  }: { headers?: Record<string, string>; body: string; acceptUntrusted?: boolean }
): Promise<HttpResponse> {
  const target = new URL(url)
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new Error('The URL must be an http or https address.')
  }
  checkLiteral(target.hostname)
  const isTls = target.protocol === 'https:'
  return new Promise((resolve, reject) => {
    const req = (isTls ? https : http).request(
      target,
      {
        agent: false,
        lookup: guardedLookup,
        method: 'POST',
        headers: {
          'user-agent': `Wiki.js/${WIKI.version}`,
          ...headers,
          'content-length': Buffer.byteLength(body)
        },
        ...(isTls && acceptUntrusted ? { rejectUnauthorized: false } : {})
      },
      (res) => {
        const chunks: Buffer[] = []
        let size = 0
        res.on('data', (chunk: Buffer) => {
          if (size < MAX_RESPONSE_BYTES) {
            chunks.push(chunk)
          }
          size += chunk.length
        })
        res.on('error', reject)
        res.on('end', () =>
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8')
          })
        )
      }
    )
    // -> A deadline for the whole exchange: the socket's own `timeout` restarts with every byte
    const timer = setTimeout(
      () => req.destroy(new Error(`${target.host} did not respond within ${TIMEOUT / 1000}s.`)),
      TIMEOUT
    )
    req.on('close', () => clearTimeout(timer))
    req.on('error', reject)
    req.end(body)
  })
}

/** Refuse any answer that is not a 2xx, with the start of what the platform said about it. */
export function assertAccepted(res: HttpResponse): void {
  if (res.statusCode < 200 || res.statusCode > 299) {
    const reason = res.body.replace(/\s+/g, ' ').trim().slice(0, 300)
    throw new Error(
      `The platform answered with HTTP ${res.statusCode}${reason ? `: ${reason}` : ''}`
    )
  }
}

/**
 * Write to a syslog server over TCP or TLS, then close.
 *
 * Syslog acknowledges nothing, so this resolves once everything has been handed over and the server
 * has closed its side, or has had a moment to. A connection that breaks before then is a failure; a
 * server that accepts messages and drops them cannot be told apart from one that keeps them.
 */
export async function sendStream(
  payload: string,
  {
    host,
    port,
    secure,
    acceptUntrusted
  }: { host: string; port: number; secure: boolean; acceptUntrusted: boolean }
): Promise<void> {
  const bare = checkLiteral(host)
  return new Promise((resolve, reject) => {
    const options = { host: bare, port, lookup: guardedLookup }
    let settled = false
    let graceTimer: NodeJS.Timeout | undefined
    const settle = (err?: Error) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      clearTimeout(graceTimer)
      socket.destroy()
      if (err) {
        reject(err)
      } else {
        resolve()
      }
    }
    const write = () => {
      socket.end(payload, () => {
        graceTimer = setTimeout(() => settle(), CLOSE_GRACE)
      })
    }
    const socket = secure
      ? tls.connect(
          {
            ...options,
            // -> SNI takes a name and never an address
            ...(net.isIP(bare) ? {} : { servername: bare }),
            rejectUnauthorized: !acceptUntrusted
          },
          write
        )
      : net.connect(options, write)
    const timer = setTimeout(
      () => settle(new Error(`${host}:${port} did not accept the events in ${TIMEOUT / 1000}s.`)),
      TIMEOUT
    )
    socket.on('error', settle)
    // -> Read and dropped, or a server that says anything at all would never be seen to close
    socket.resume()
    socket.on('close', () =>
      settle(
        socket.writableFinished
          ? undefined
          : new Error(`${host}:${port} closed the connection before the events were sent.`)
      )
    )
  })
}

/** Send each message as a datagram of its own. Nothing says whether any of them arrived. */
export async function sendDatagrams(
  messages: string[],
  { host, port }: { host: string; port: number }
): Promise<void> {
  // -> IPv4 first: there is no connection to fail over IPv6 and fall back, and a collector listening on
  //    one of the two is listening on that one
  const { address, family } = await dns.lookup(checkLiteral(host), { order: 'ipv4first' })
  refuseMetadata(host, [address])
  const socket = dgram.createSocket(family === 6 ? 'udp6' : 'udp4')
  try {
    for (const message of messages) {
      await new Promise<void>((resolve, reject) => {
        // -> Where the operating system reports a refused port, and an unhandled `error` is fatal
        socket.once('error', reject)
        socket.send(message, port, address, (err) => {
          socket.off('error', reject)
          if (err) {
            reject(err)
          } else {
            resolve()
          }
        })
      })
    }
  } finally {
    // -> An error reported after the last send has no listener left
    socket.on('error', () => {})
    socket.close()
  }
}
