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
   * AUTH CONFIG - The instance-wide authentication settings. Used both ways: as the response, and
   * as a partial update body
   */
  app.addSchema({
    $id: 'AuthConfig',
    type: 'object',
    properties: {
      allowPasskeys: {
        type: 'boolean',
        description:
          'Whether a passkey may be registered or signed in with. Turned off, the passkeys already registered are kept and start working again the moment it is turned back on.'
      },
      allowProfileEditing: {
        type: 'boolean',
        description:
          'Whether a user may edit their own profile. Off for an instance whose user records are owned by an identity provider.'
      },
      allowPersonalTokens: {
        type: 'boolean',
        description:
          'Whether users may create personal access tokens. Turned off, the tokens already created stop working too; they are kept, and work again the moment it is turned back on.'
      },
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
