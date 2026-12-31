import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { attachmentDisposition } from '../../../helpers/common.ts'
import { objectStorageModule, signingBaseUrl } from '../../../helpers/storageObjects.ts'
import { checkStorageHostLiteral, storageAgents } from '../../../helpers/storageNetwork.ts'
import type { ObjectStoreClient } from '../../../helpers/storageObjects.ts'
import type { StorageTarget } from '../../../models/storage.ts'
import type { StoragePolicy } from '../../../models/security.ts'

/** Live clients, keyed by target. See `clientFor`. */
const clients = new Map<string, { client: S3Client; fingerprint: string }>()

/** The settings a client is built from — a change to any of them needs a new one. */
function configFingerprint(target: StorageTarget, policy: StoragePolicy): string {
  const c = target.config
  return JSON.stringify([
    c.endpoint,
    c.region,
    c.accessKeyId,
    c.secretAccessKey,
    c.forcePathStyle,
    policy
  ])
}

/**
 * What the client authenticates with: the target's own key, or — only while the operator allows local
 * credentials — nothing, which leaves the SDK to its own chain (an IAM role on the instance, the
 * standard `AWS_*` environment variables, a shared credentials file).
 *
 * @throws When the target has no key and may not do without one
 */
function credentialsFor(
  target: StorageTarget,
  policy: StoragePolicy
): { credentials?: { accessKeyId: string; secretAccessKey: string } } {
  const { accessKeyId, secretAccessKey } = target.config
  if (accessKeyId && secretAccessKey) {
    return { credentials: { accessKeyId, secretAccessKey } }
  }
  if (!policy.allowLocalCredentials) {
    throw new Error(
      'This target needs both an Access Key ID and a Secret Access Key. A target can do without them, and use the credentials the server already has, only while "Allow Use of Local Credentials / Environment Variables" is on under Admin → Security → Outbound Access.'
    )
  }
  return {}
}

/**
 * Where the client connects, and through what.
 *
 * - **No endpoint** is AWS itself, whose hosts the SDK builds from the region (which it holds to a
 *   DNS label) and the bucket. Not checked against the storage settings: nobody chose them but AWS,
 *   and a VPC endpoint answers for them with a private address. While local credentials are not
 *   allowed, the `AWS_ENDPOINT_URL*` environment variables and the shared config's `endpoint_url` are
 *   ignored, since they would move it.
 * - **A custom endpoint** is held to the storage settings on every connection (`storageAgents`), and
 *   needs the target's own key: a token from the server's own credentials would go to wherever the
 *   field points.
 *
 * @throws When the endpoint is not a URL, or may not be connected to
 */
function connectionFor(target: StorageTarget, policy: StoragePolicy): Record<string, any> {
  const { endpoint, accessKeyId, secretAccessKey } = target.config
  if (!endpoint) {
    return policy.allowLocalCredentials ? {} : { ignoreConfiguredEndpointUrls: true }
  }
  if (!(accessKeyId && secretAccessKey)) {
    throw new Error(
      'This target has no Access Key ID and Secret Access Key of its own, and uses the credentials the server already has, so it can only connect to AWS itself. Clear the Endpoint, or enter a key for it.'
    )
  }
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    throw new Error(
      `"${endpoint}" is not a valid Endpoint. Give the full URL of the service, such as https://s3.example.com.`
    )
  }
  const refusal = checkStorageHostLiteral(url.hostname, policy)
  if (refusal) {
    throw new Error(refusal)
  }
  return { endpoint, requestHandler: storageAgents(policy) }
}

/**
 * The S3 client for this target, built once and kept.
 *
 * Rebuilt when the configuration or the storage settings change, so a rotated key takes effect on the
 * next operation rather than at the next restart, and a setting turned off on the next connection.
 *
 * @throws When the target may not connect as configured — see `credentialsFor` and `connectionFor`
 */
function clientFor(target: StorageTarget): S3Client {
  const policy = WIKI.models.security.storagePolicy()
  const fingerprint = configFingerprint(target, policy)
  const cached = clients.get(target.id)
  if (cached && cached.fingerprint === fingerprint) {
    return cached.client
  }
  const { region, forcePathStyle } = target.config
  const client = new S3Client({
    region: region || 'us-east-1',
    ...connectionFor(target, policy),
    ...(forcePathStyle ? { forcePathStyle: true } : {}),
    ...credentialsFor(target, policy)
  })
  clients.set(target.id, { client, fingerprint })
  return client
}

/**
 * The client and bucket a signature should be made against.
 *
 * SigV4 covers the `Host` header, so a URL signed for the bucket's own address and then rewritten
 * onto a CDN domain carries a signature for the wrong host and is rejected. The domain has to be
 * signed *for*, which means a client pointed at it rather than the ordinary client with its output
 * edited afterwards.
 *
 * Which of the two forms that takes depends on what sits at the domain, and `forcePathStyle` is the
 * target's existing answer to exactly that question for the store itself:
 *
 * - **off** — the domain *is* the bucket, which is what a Cloudflare R2 custom domain or a Spaces CDN
 *   endpoint is. The SDK spells this `bucketEndpoint`, and it means the `Bucket` *parameter* carries
 *   the URL: passing the bucket's name alongside it fails outright.
 * - **on** — the bucket is the first path segment, which is what a reverse proxy onto MinIO looks
 *   like, and the endpoint and the bucket name are then both ordinary.
 *
 * Not cached: signing is per request, and an administrator changing the base URL must not have to
 * wait for anything to expire before seeing it.
 */
function signingTargetFor(
  target: StorageTarget,
  baseUrl: string | null
): { client: S3Client; bucket: string } {
  if (!baseUrl) {
    return { client: clientFor(target), bucket: target.config.bucket }
  }
  // -> Signing connects nowhere, so the base URL is not held to the storage settings. What signs is,
  //    and the server's own credentials sign only while they may be used at all
  const { region, forcePathStyle } = target.config
  const credentials = credentialsFor(target, WIKI.models.security.storagePolicy())
  if (forcePathStyle) {
    return {
      client: new S3Client({
        region: region || 'us-east-1',
        endpoint: baseUrl,
        forcePathStyle: true,
        ...credentials
      }),
      bucket: target.config.bucket
    }
  }
  return {
    client: new S3Client({ region: region || 'us-east-1', bucketEndpoint: true, ...credentials }),
    bucket: baseUrl
  }
}

/**
 * Whether the store is telling us the key simply is not there.
 *
 * A missing bucket answers 404 as well, and is no such thing: it is a target that cannot hold
 * anything, and read as a missing file it would send every reader on to the next target with
 * nothing recorded against this one. So any 404 counts except the one that names the bucket. Any,
 * rather than `NoSuchKey` alone, because not every compatible store sends a code with it.
 */
function isNotFound(err: any): boolean {
  if (err?.name === 'NoSuchBucket') {
    return false
  }
  return (
    err?.name === 'NoSuchKey' || err?.name === 'NotFound' || err?.$metadata?.httpStatusCode === 404
  )
}

const s3Client: ObjectStoreClient = {
  async put(target, key, data, contentType) {
    await clientFor(target).send(
      new PutObjectCommand({
        Bucket: target.config.bucket,
        Key: key,
        Body: data,
        ContentType: contentType,
        // -> Omitted rather than sent as Standard: a compatible store that does not implement
        //    storage classes will reject the header outright rather than ignore it
        ...(target.config.storageClass && target.config.storageClass !== 'STANDARD'
          ? { StorageClass: target.config.storageClass }
          : {})
      })
    )
  },

  async get(target, key) {
    try {
      const resp = await clientFor(target).send(
        new GetObjectCommand({ Bucket: target.config.bucket, Key: key })
      )
      const bytes = await resp.Body?.transformToByteArray()
      return bytes ? Buffer.from(bytes) : null
    } catch (err: any) {
      if (isNotFound(err)) {
        // -> This target does not have the file: enabled after the upload, or removed from outside
        //    the wiki. Not a fault — the caller asks the next target.
        return null
      }
      throw err
    }
  },

  async remove(target, key) {
    try {
      await clientFor(target).send(
        new DeleteObjectCommand({ Bucket: target.config.bucket, Key: key })
      )
    } catch (err: any) {
      // -> S3 itself answers a delete of a missing key with success; not every compatible store does
      if (!isNotFound(err)) {
        throw err
      }
    }
  },

  async copy(target, fromKey, toKey) {
    try {
      await clientFor(target).send(
        new CopyObjectCommand({
          Bucket: target.config.bucket,
          // -> The source is bucket-qualified and URI-encoded, which is the one part of this API that
          //    does not take a plain key: a `#` or a `+` in a file name would otherwise be read as
          //    part of the URL rather than as part of the name
          CopySource: encodeURI(`${target.config.bucket}/${fromKey}`),
          Key: toKey
        })
      )
      return true
    } catch (err: any) {
      if (isNotFound(err)) {
        return false
      }
      throw err
    }
  },

  async presign(target, { key, expiresInSeconds, contentType, downloadAs }) {
    const { client, bucket } = signingTargetFor(target, signingBaseUrl(target))
    /*
      The response headers travel in the signature rather than being left to the object's own
      metadata: the wiki knows what it thinks the file is and whether this request was a download,
      and neither of those is necessarily what was stored — an object written by an older instance,
      or one uploaded straight into the bucket, carries whatever it carries.
    */
    return getSignedUrl(
      client,
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        ResponseContentType: contentType,
        ...(downloadAs ? { ResponseContentDisposition: attachmentDisposition(downloadAs) } : {})
      }),
      { expiresIn: expiresInSeconds }
    )
  }
}

/**
 * S3 object storage module
 *
 * Amazon S3 and everything that speaks its API. One module rather than the three that 2.x shipped —
 * an AWS one, a DigitalOcean one and a custom one — because the difference between them is an
 * endpoint and a region, and treating that as a preset meant a new module for every service that
 * appeared. Empty endpoint is AWS; anything else is whichever store the URL points at.
 *
 * The keys are the same paths the disk target writes, under whatever `pathPrefix` this target starts
 * at, so a bucket and a folder hold the wiki's content laid out identically. See
 * `helpers/storageObjects.ts` for everything above the four calls below.
 */
export default objectStorageModule(s3Client)
