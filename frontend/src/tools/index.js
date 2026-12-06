/**
 * The Tools overlay's catalogue (`components/ToolsOverlay.vue`).
 *
 * Every tool is its own component, imported only when it is first opened, so the catalogue costs the
 * overlay nothing but this list however long it grows -- and a tool's libraries (bcrypt, the hash
 * WASM, the cron parser) are fetched by whoever opens that tool and nobody else.
 *
 * A tool's strings are `tools.<id>.title` and `tools.<id>.description`; its category's label is
 * `tools.categories.<category>`. `keywords` are what the quick find matches besides the two strings,
 * in English, since they name the algorithms and formats a tool handles rather than translating it.
 *
 * `available`, where present, is asked with the user store and decides whether the tool is listed.
 * It hides a door, nothing more: a tool that talks to the server is answered by the server.
 *
 * `fill`, where true, gives the tool the panel's full width and height instead of a column of
 * reading width -- for a drawing, which the tool's root then fills with `flex: 1`.
 */

/**
 * Every category. The overlay lists them, and the tools in each, alphabetically by their translated
 * label, so neither the order here nor the order of `TOOLS` decides anything.
 */
export const TOOL_CATEGORIES = [
  'cryptography',
  'converters',
  'formats',
  'generators',
  'network',
  'authoring',
  'content'
]

export const TOOLS = [
  // CRYPTOGRAPHY
  {
    id: 'bcrypt',
    category: 'cryptography',
    icon: 'la:user-lock',
    keywords: 'bcrypt password hash salt rounds verify compare',
    component: () => import('./ToolBcrypt.vue')
  },
  {
    id: 'hash',
    category: 'cryptography',
    icon: 'la:fingerprint',
    keywords:
      'hash digest checksum md5 sha1 sha256 sha384 sha512 sha3 keccak blake2 blake3 ripemd crc32 hmac file verify sha256sum shasum sums integrity download',
    component: () => import('./ToolHash.vue')
  },
  {
    id: 'keyPair',
    category: 'cryptography',
    icon: 'la:shield-alt',
    keywords:
      'key pair generate rsa ecdsa ec ed25519 x25519 p-256 p-384 p-521 pem jwk ssh openssh pkcs8 private public',
    component: () => import('./ToolKeyPair.vue')
  },
  {
    id: 'keyConvert',
    category: 'cryptography',
    icon: 'la:retweet',
    keywords:
      'key convert pem jwk ssh openssh authorized_keys pkcs1 pkcs8 spki sec1 der fingerprint thumbprint inspect',
    component: () => import('./ToolKeyConvert.vue')
  },
  {
    id: 'signature',
    category: 'cryptography',
    icon: 'la:file-signature',
    keywords: 'sign verify signature rsa pss pkcs1 ecdsa ed25519 eddsa der raw message',
    component: () => import('./ToolSignature.vue')
  },
  {
    id: 'certificate',
    category: 'cryptography',
    icon: 'la:stamp',
    keywords:
      'certificate generator self-signed x509 x.509 csr pkcs10 signing request tls ssl ca san pem private key openssl',
    component: () => import('./ToolCertificate.vue')
  },
  {
    id: 'otp',
    category: 'cryptography',
    icon: 'la:mobile-alt',
    keywords:
      'totp hotp otp one-time password 2fa mfa two-factor authenticator google authenticator otpauth rfc 6238 4226 code',
    component: () => import('./ToolOtp.vue')
  },
  {
    id: 'kdf',
    category: 'cryptography',
    icon: 'la:layer-group',
    keywords:
      'kdf key derivation pbkdf2 hkdf scrypt argon2 argon2id argon2i argon2d password hash salt phc stretch rfc 8018 5869 7914 9106',
    component: () => import('./ToolKdf.vue')
  },

  // CONVERTERS
  {
    id: 'case',
    category: 'converters',
    icon: 'la:font',
    keywords: 'case camel pascal snake kebab constant title sentence upper lower',
    component: () => import('./ToolCase.vue')
  },
  {
    id: 'chmod',
    category: 'converters',
    icon: 'la:user-shield',
    keywords:
      'chmod permissions mode octal symbolic unix linux file rwx owner group others setuid setgid sticky umask ls',
    component: () => import('./ToolChmod.vue')
  },
  {
    id: 'color',
    category: 'converters',
    icon: 'la:palette',
    keywords: 'color colour hex rgb hsl hwb cmyk oklch picker',
    component: () => import('./ToolColor.vue')
  },
  {
    id: 'datetime',
    category: 'converters',
    icon: 'la:clock',
    keywords: 'date time datetime timestamp unix epoch iso 8601 rfc timezone',
    component: () => import('./ToolDatetime.vue')
  },
  {
    id: 'meetingPlanner',
    category: 'converters',
    icon: 'la:business-time',
    keywords: 'meeting planner time zone timezone schedule interim world clock utc',
    component: () => import('./ToolMeetingPlanner.vue')
  },
  {
    id: 'base',
    category: 'converters',
    icon: 'la:calculator',
    keywords: 'integer number base radix binary octal decimal hexadecimal hex',
    component: () => import('./ToolBase.vue')
  },
  {
    id: 'slugify',
    category: 'converters',
    icon: 'la:link',
    keywords: 'slug slugify url path permalink',
    component: () => import('./ToolSlugify.vue')
  },

  // ENCODINGS & FORMATS
  {
    id: 'baseEncoding',
    category: 'formats',
    icon: 'la:code',
    keywords: 'base64 base64url base32 base32hex base16 hex rfc 4648 encode decode',
    component: () => import('./ToolBaseEncoding.vue')
  },
  {
    id: 'uri',
    category: 'formats',
    icon: 'la:percent',
    keywords: 'uri url percent encoding encodeuricomponent rfc 3986 query parameters parse',
    component: () => import('./ToolUri.vue')
  },
  {
    id: 'punycode',
    category: 'formats',
    icon: 'la:globe',
    keywords: 'punycode idn idna xn-- domain international rfc 3492 5891 uts46',
    component: () => import('./ToolPunycode.vue')
  },
  {
    id: 'unicode',
    category: 'formats',
    icon: 'la:language',
    keywords:
      'unicode code point utf-8 utf-16 normalization nfc nfd nfkc nfkd bidi invisible zero width',
    component: () => import('./ToolUnicode.vue')
  },
  {
    id: 'jwt',
    category: 'formats',
    icon: 'la:id-badge',
    keywords:
      'jwt jws jwe jose json web token signature verify claims jwk thumbprint hs256 rs256 es256 eddsa bearer',
    component: () => import('./ToolJwt.vue')
  },
  {
    id: 'structuredFields',
    category: 'formats',
    icon: 'la:stream',
    keywords:
      'structured fields sfv http header field value rfc 9651 8941 list dictionary item parameters parse serialize',
    component: () => import('./ToolStructuredFields.vue')
  },
  {
    id: 'jsonPatch',
    category: 'formats',
    icon: 'la:file-code',
    keywords: 'json patch pointer merge diff rfc 6901 6902 7396 apply',
    component: () => import('./ToolJsonPatch.vue')
  },
  {
    id: 'jsonMinify',
    category: 'formats',
    icon: 'la:compress-arrows-alt',
    keywords:
      'json minify minifier compress whitespace compact pretty print format beautify indent',
    component: () => import('./ToolJsonMinify.vue')
  },
  {
    id: 'regex',
    category: 'formats',
    icon: 'la:asterisk',
    keywords:
      'regex regexp regular expression pattern match test replace capture groups named flags javascript',
    component: () => import('./ToolRegex.vue')
  },
  {
    id: 'x509',
    category: 'formats',
    icon: 'la:certificate',
    keywords:
      'x509 x.509 certificate pem der asn1 asn.1 csr key tls ssl fingerprint san decode pkix',
    component: () => import('./ToolX509.vue')
  },

  // GENERATORS
  {
    id: 'crontab',
    category: 'generators',
    icon: 'la:calendar-alt',
    keywords: 'cron crontab schedule expression',
    component: () => import('./ToolCrontab.vue')
  },
  {
    id: 'password',
    category: 'generators',
    icon: 'la:key',
    keywords:
      'password passphrase random secret generate token api key bytes hex base64 base64url base32 entropy',
    component: () => import('./ToolPassword.vue')
  },
  {
    id: 'qrCode',
    category: 'generators',
    icon: 'la:qrcode',
    keywords: 'qr qrcode barcode 2d link url wifi wi-fi vcard contact png svg',
    component: () => import('./ToolQrCode.vue')
  },
  {
    id: 'uuid',
    category: 'generators',
    icon: 'la:barcode',
    keywords: 'uuid guid v1 v4 v5 v7 identifier',
    component: () => import('./ToolUuid.vue')
  },

  // NETWORK
  {
    id: 'ipv4Subnet',
    category: 'network',
    icon: 'la:network-wired',
    keywords: 'ipv4 ip subnet cidr netmask mask wildcard broadcast network hosts prefix calculator',
    component: () => import('./ToolIpv4Subnet.vue')
  },
  {
    id: 'ipv4Convert',
    category: 'network',
    icon: 'la:exchange-alt',
    keywords: 'ipv4 ip address integer decimal hex binary octal ipv6 mapped reverse dns arpa ptr',
    component: () => import('./ToolIpv4Convert.vue')
  },
  {
    id: 'ipv4Range',
    category: 'network',
    icon: 'la:list-ol',
    keywords: 'ipv4 ip range expand list cidr block addresses aggregate summarize',
    component: () => import('./ToolIpv4Range.vue')
  },
  {
    id: 'ipv6',
    category: 'network',
    icon: 'la:sitemap',
    keywords:
      'ipv6 ip address subnet prefix cidr canonical rfc 5952 compress expand reverse ip6.arpa eui-64 mac link-local teredo 6to4 nat64',
    component: () => import('./ToolIpv6.vue')
  },
  {
    id: 'asn',
    category: 'network',
    icon: 'la:route',
    keywords: 'asn as number autonomous system asplain asdot bgp rfc 5396 private documentation',
    component: () => import('./ToolAsn.vue')
  },
  {
    id: 'dnsRecord',
    category: 'network',
    icon: 'la:server',
    keywords: 'dns txt record split spf dmarc dkim ds dnskey dnssec key tag digest zone',
    component: () => import('./ToolDnsRecord.vue')
  },

  // AUTHORING
  {
    id: 'packetDiagram',
    category: 'authoring',
    icon: 'la:th',
    keywords: 'packet header diagram ascii art figure bits fields rfc protocol format',
    component: () => import('./ToolPacketDiagram.vue')
  },
  {
    id: 'bcp14',
    category: 'authoring',
    icon: 'la:spell-check',
    keywords: 'bcp14 bcp 14 rfc2119 rfc8174 keywords must should may requirements boilerplate',
    component: () => import('./ToolBcp14.vue')
  },
  {
    id: 'textCheck',
    category: 'authoring',
    icon: 'la:text-width',
    keywords:
      'idnits line length 72 columns tabs ascii non-ascii whitespace reflow wrap draft text',
    component: () => import('./ToolTextCheck.vue')
  },

  // CONTENT MANAGEMENT
  {
    id: 'brokenLinks',
    category: 'content',
    icon: 'la:unlink',
    keywords: 'broken links red dead missing pages',
    // -> The pages listed are the ones the caller may edit, which a guest never can in a way worth a tool
    available: (userStore) => userStore.authenticated,
    component: () => import('./ToolBrokenLinks.vue')
  },
  {
    id: 'pageGraph',
    category: 'content',
    icon: 'la:project-diagram',
    keywords: 'visualize graph map tree radial links relations sections pages overview sitemap',
    // -> For guests too: the server answers with the pages the caller may read, and nothing else
    fill: true,
    component: () => import('./ToolPageGraph.vue')
  }
]
