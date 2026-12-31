import { AUTH_AUDIENCE_MODES } from '../../helpers/authAudience.ts'
import type { FastifyInstance } from 'fastify'

export async function registerSchemas(app: FastifyInstance): Promise<void> {
  /**
   * AUTH LOGIN RESULT - Where a login attempt got to, and what the client must do next
   */
  app.addSchema({
    $id: 'AuthLoginResult',
    type: 'object',
    properties: {
      ok: {
        type: 'boolean'
      },
      authenticated: {
        type: 'boolean',
        description: 'Present, and true, only once the session is actually logged in.'
      },
      nextAction: {
        type: 'string',
        enum: ['redirect', 'changePassword', 'provideTfa', 'setupTfa', 'verifyEmail'],
        description:
          'What the client has to do to finish. Anything other than `redirect` means the attempt is not a login yet. `changePassword`, `provideTfa` and `setupTfa` are continued with `continuationToken`; `verifyEmail` — only ever from registration — is not continued here at all, since the link in the email is what finishes it.'
      },
      continuationToken: {
        type: 'string',
        description: 'Stands for this half-finished login. Sent back with whatever it asked for.'
      },
      tfaQRImage: {
        type: 'string',
        description:
          'For `setupTfa` only: the `otpauth://` URI as an SVG QR code, to be rendered as-is.'
      },
      tfaSecret: {
        type: 'string',
        description:
          'For `setupTfa` only: the base32 secret that QR code encodes, for a user typing it into an authenticator app rather than scanning it.'
      },
      redirect: {
        type: 'string',
        description:
          "Where to send the user once logged in, when they were not on their way to a page: the first-login or login redirect of the first of their groups that sets one, otherwise the site's. A path within this wiki, or a URL."
      }
    }
  })

  /**
   * AUTH MODULE - An authentication module as found on disk
   */
  app.addSchema({
    $id: 'AuthModule',
    type: 'object',
    properties: {
      key: {
        type: 'string',
        description: 'Directory name under `modules/authentication`.'
      },
      title: {
        type: 'string'
      },
      description: {
        type: 'string'
      },
      logo: {
        type: 'string'
      },
      icon: {
        type: 'string'
      },
      color: {
        type: 'string'
      },
      isAvailable: {
        type: 'boolean'
      },
      useForm: {
        type: 'boolean',
        description: 'Whether logging in through it means submitting a username and password.'
      },
      usernameType: {
        type: 'string'
      },
      props: {
        type: 'object',
        additionalProperties: true,
        description:
          'The module configuration, declared in its `definition.yml`: each entry carries a `type`, `title`, `hint`, `default` and the display hints the admin area renders a control from. A `readOnly` prop is shown but cannot be changed, and is silently kept at its stored value when written to.'
      },
      refs: {
        type: 'object',
        additionalProperties: true,
        description:
          'Read-only values the administrator needs to configure the other side, such as a callback URL. `{host}` and `{id}` are placeholders for the wiki origin and the strategy ID.'
      }
    }
  })

  /**
   * AUTH AUDIENCE - Who an instance-wide authentication setting is for
   */
  app.addSchema({
    $id: 'AuthAudience',
    type: 'object',
    required: ['mode'],
    properties: {
      mode: {
        type: 'string',
        enum: [...AUTH_AUDIENCE_MODES],
        description:
          '`ALL` is everybody and `NONE` nobody. `ONLY` is the members of any of `groups`, and nobody when it is empty. `EXCEPT` is everybody but the members of any of `groups`.'
      },
      groups: {
        type: 'array',
        maxItems: 1000,
        items: { type: 'string', format: 'uuid' },
        description:
          'The groups `ONLY` and `EXCEPT` are about, and ignored for the other two modes. The guests group is refused.'
      }
    }
  })

  /**
   * AUTH ALLOWANCES - What the instance-wide authentication settings come to for one requester
   */
  app.addSchema({
    $id: 'AuthAllowances',
    type: 'object',
    description:
      'Whether the signed-in user is allowed each of these. For a requester who has not signed in, whether anybody is.',
    properties: {
      allowPasskeys: { type: 'boolean' },
      allowProfileEditing: { type: 'boolean' },
      allowPersonalTokens: { type: 'boolean' }
    }
  })

  /**
   * AUTH CONFIG - The instance-wide authentication settings. Used both ways: as the response, and
   * as a partial update body
   */
  app.addSchema({
    $id: 'AuthConfig',
    type: 'object',
    description:
      '`allowPasskeys` is who may register a passkey and sign in with one, `allowProfileEditing` who may edit their own profile, and `allowPersonalTokens` who may create and use personal access tokens. A passkey or a token whose owner is not allowed it is kept, and works again the moment they are. Holding `manage:system` makes no difference to any of them.',
    properties: {
      allowPasskeys: { $ref: 'AuthAudience#' },
      allowProfileEditing: { $ref: 'AuthAudience#' },
      allowPersonalTokens: { $ref: 'AuthAudience#' },
      clearCredentialsOnProviderLink: {
        type: 'boolean',
        description:
          'Whether the first sign-in through an identity provider into an account that already existed removes every other way into it: the local password, 2FA, passkeys, personal access tokens and sessions. Off by default. On, an account created or registered under a directory user’s address before that person first signed in cannot be kept by whoever chose its password.'
      },
      passkeyRpId: {
        type: 'string',
        maxLength: 253,
        description:
          'A shared domain to bind passkeys to (the WebAuthn RP ID), such as `example.com`, so that one passkey signs in on every site whose hostname is that domain or a subdomain of it. Empty, the default, binds each passkey to the hostname of the site it was registered on. A site whose hostname is outside the domain keeps using its own hostname. Passkeys already registered stay bound to the RP ID they were created with, so changing this means users register their passkeys again on the affected sites.'
      },
      sessionTimeout: {
        type: 'string',
        maxLength: 20,
        description:
          'How long a session lasts after the last request that used it, as one number and a unit (`m`, `h`, `d`, `w` or `y`), such as `8h` or `30d`. Between 15 minutes and a year, `30d` by default. Every request starts it again, including the ones an open and visible tab sends by itself. A change applies to sessions already open, so shortening it signs out everybody who has not used the wiki within the new timeout.'
      }
    }
  })

  /**
   * AUTH STRATEGY - A configured instance of a module
   */
  app.addSchema({
    $id: 'AuthStrategy',
    type: 'object',
    properties: {
      id: {
        type: 'string',
        format: 'uuid'
      },
      module: {
        type: 'string',
        description: 'Key of the module this strategy is an instance of.'
      },
      displayName: {
        type: 'string'
      },
      isEnabled: {
        type: 'boolean'
      },
      registration: {
        type: 'boolean'
      },
      allowedEmailRegex: {
        type: 'string'
      },
      autoEnrollGroups: {
        type: 'array',
        items: {
          type: 'string',
          format: 'uuid'
        }
      },
      config: {
        type: 'object',
        additionalProperties: true,
        description:
          'Values for the module props, completed with the module defaults for any prop that has none stored yet. A prop declared `sensitive` is write-only: where one holds a value it reads as a fixed mask instead, and sending that mask back leaves the stored secret alone.'
      }
    }
  })

  /**
   * AUTH STRATEGY INPUT - Used both ways: to create a strategy, and as a partial update
   */
  app.addSchema({
    $id: 'AuthStrategyInput',
    type: 'object',
    properties: {
      module: {
        type: 'string',
        maxLength: 255,
        description:
          'Only on create, and only a module that exists on disk. Cannot be changed after.'
      },
      displayName: {
        type: 'string',
        maxLength: 255,
        description: 'Defaults to the module title on create.'
      },
      isEnabled: {
        type: 'boolean'
      },
      registration: {
        type: 'boolean',
        description:
          'Whether an account is created for somebody who has none yet. For the providers that sign users in elsewhere (OpenID Connect, Google, GitHub) that happens on the way through a first successful sign-in; for the local module it is what puts the registration form on the login screen.'
      },
      allowedEmailRegex: {
        type: 'string',
        maxLength: 255,
        description:
          'Must be a valid regular expression. Limits which addresses an account may be created for, and applies where registration does — a pattern that will not compile allows nobody.'
      },
      autoEnrollGroups: {
        type: 'array',
        items: {
          type: 'string',
          format: 'uuid'
        },
        description:
          'Groups a self-registered user joins, whether they registered on the login screen or arrived through a provider. The guests group is refused.'
      },
      config: {
        type: 'object',
        additionalProperties: true,
        description:
          'Values for the module props. Validated against what the module declares: an unknown key is dropped, a wrong type is refused, and a read-only prop keeps its stored value. A sensitive prop sent back as the mask it was read as keeps its stored value too; send a new value to replace the secret, or an empty string to remove it. On create there is nothing to keep, so the mask leaves the prop unset.'
      }
    }
  })
}
