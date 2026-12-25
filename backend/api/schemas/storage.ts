import {
  CONTENT_TYPES,
  STORAGE_DELIVERY_MODES,
  STORAGE_TARGET_STATUSES
} from '../../models/storage.ts'
import type { FastifyInstance } from 'fastify'

export async function registerSchemas(app: FastifyInstance): Promise<void> {
  /**
   * STORAGE TARGET - A storage module as configured for a site
   */
  app.addSchema({
    $id: 'StorageTarget',
    type: 'object',
    properties: {
      id: {
        type: 'string',
        format: 'uuid'
      },
      module: {
        type: 'string',
        description: 'Directory name under `modules/storage`.'
      },
      isEnabled: {
        type: 'boolean'
      },
      title: {
        type: 'string'
      },
      description: {
        type: 'string'
      },
      icon: {
        type: 'string'
      },
      banner: {
        type: 'string'
      },
      contentTypes: {
        type: 'object',
        description:
          'Which kinds of content are written to this target. Not a choice between targets: a site may store the same kind in several places at once, and every one of them receives a copy.',
        properties: {
          activeTypes: {
            type: 'array',
            items: {
              type: 'string',
              enum: [...CONTENT_TYPES]
            }
          }
        }
      },
      assetDelivery: {
        type: 'object',
        description:
          'How assets reach the user. `isDirectAccessSupported` comes from the module and is read-only.',
        properties: {
          isDirectAccessSupported: {
            type: 'boolean',
            description:
              'Whether this module can sign a URL a reader fetches the file from directly. True for the object stores and nothing else.'
          },
          isDeliverySupported: {
            type: 'boolean',
            description:
              "Whether a site may nominate this target to answer readers' requests. False for SFTP, which is a place to keep a copy of the content rather than one to serve it from - it is still written to, exported to and imported from. A nomination on such a target is refused, and it answers a read only as a last resort, once every target that may serve has been asked and had nothing."
          },
          mode: {
            type: 'string',
            enum: [...STORAGE_DELIVERY_MODES],
            description:
              '`streaming` sends the bytes through the wiki; `direct` answers with a redirect to a URL the store signed. Only consulted on the target nominated for the content type being asked for. Stored as `streaming` on a module that cannot do the other.'
          },
          baseUrl: {
            type: 'string',
            description:
              "The origin a direct link is built on, in place of the store's own - a CDN or custom domain in front of the bucket. The signature is made for that host rather than moved onto it afterwards, so it must be a domain that actually fronts the bucket."
          },
          linkExpiration: {
            type: 'string',
            description:
              "How long a direct link stays valid, e.g. `5m` or `1h`. Capped at 7 days, which is as far as any of these providers will sign. Short by default: the link carries none of the wiki's page rules, so its lifetime is how long it can be passed on."
          },
          servedTypes: {
            type: 'array',
            description:
              'The content types a request for a file is answered from this target. A subset of `contentTypes.activeTypes`, since a target can only serve back what it was asked to store, and across a site each type names at most one target.',
            items: {
              type: 'string',
              enum: [...CONTENT_TYPES]
            }
          }
        }
      },
      props: {
        type: 'object',
        additionalProperties: true,
        description:
          "The module configuration, declared in its `definition.yml`: each entry carries a `type`, `title`, `hint`, `default` and the display hints the admin area renders a control from. A `readOnly` prop is shown but cannot be changed, and is silently kept at its stored value when written to.\n\n`localPath` says that a prop holds a path on this server: `data` is a folder the target writes into, `credential` a file it reads a key from. See `config` on the update for what each may be set to.\n\n`git` says that git reads a prop: `remote` is a repository address, `branch` a branch name.\n\n`ssh` says that a prop is about recognizing an SSH server: `known-hosts` holds its host keys, one per line in the format of a `known_hosts` file, and `any-host-key` is a switch accepting every key, which can be turned on only while `storageAllowAnyHostKey` is on in the security configuration.\n\n`credentialScope` says that a prop decides what the target's credentials are presented to — a host, or the repository on it. See `config` on the update for what changing one does to a stored secret.\n\n`pattern` is a regular expression a string value has to match in full."
      },
      config: {
        type: 'object',
        additionalProperties: true,
        description:
          'Values for the module props, completed with the module defaults for any prop that has none stored yet. A prop declared `sensitive` is write-only: where one holds a value it reads as a fixed mask instead, and sending that mask back leaves the stored secret alone.'
      },
      actions: {
        type: 'array',
        description:
          'Operations that can be run on demand. Empty for a module without an implementation, since there would be nothing to run.',
        items: {
          type: 'object',
          properties: {
            handler: {
              type: 'string'
            },
            label: {
              type: 'string'
            },
            hint: {
              type: 'string'
            },
            warn: {
              type: 'string',
              description: 'Present when the action destroys data.'
            },
            icon: {
              type: 'string'
            }
          }
        }
      },
      state: {
        type: 'object',
        description:
          'How the target is behaving, as opposed to how it is configured. Read-only and absent from `StorageTargetInput`: it records the outcome of the last operation the wiki asked of this target, not anything an administrator sets. `warning` is an operation that failed without being refused - a page copy that could not be written - and `error` is one that was reported to whoever asked, such as a failed upload. A subsequent success clears either.',
        properties: {
          status: {
            type: 'string',
            enum: [...STORAGE_TARGET_STATUSES]
          },
          message: {
            type: 'string',
            description: 'What went wrong. Empty when healthy.'
          },
          updatedAt: {
            type: ['string', 'null'],
            description:
              'When the status was last written, or null for a target that has not been asked to do anything yet.'
          }
        }
      }
    }
  })

  /**
   * STORAGE TARGET INPUT - A partial update of one target
   */
  app.addSchema({
    $id: 'StorageTargetInput',
    type: 'object',
    required: ['id'],
    properties: {
      id: {
        type: 'string',
        format: 'uuid'
      },
      isEnabled: {
        type: 'boolean',
        description:
          'The database target cannot be disabled, and a module without an implementation cannot be enabled.'
      },
      contentTypes: {
        type: 'object',
        properties: {
          activeTypes: {
            type: 'array',
            items: {
              type: 'string',
              enum: [...CONTENT_TYPES]
            }
          }
        }
      },
      assetDelivery: {
        type: 'object',
        description: 'Direct access asked of a module that cannot do it is stored as streaming.',
        properties: {
          mode: {
            type: 'string',
            enum: [...STORAGE_DELIVERY_MODES]
          },
          baseUrl: {
            type: 'string',
            maxLength: 1024,
            description: "A full http or https origin, or empty for the store's own address."
          },
          linkExpiration: {
            type: 'string',
            maxLength: 32,
            description: 'A whole number of minutes or hours, at most 7 days.'
          },
          servedTypes: {
            type: 'array',
            description: 'Refused for a content type this target is not also configured to store.',
            items: {
              type: 'string',
              enum: [...CONTENT_TYPES]
            }
          }
        }
      },
      config: {
        type: 'object',
        additionalProperties: true,
        description:
          'Values for the module props. Validated against what the module declares: an unknown key is dropped, a wrong type is refused, and a read-only prop keeps its stored value. A sensitive prop sent back as the mask it was read as keeps its stored value too; send a new value to replace the secret, or an empty string to remove it.\n\nA stored secret is only kept for the destination it was entered for. When a prop declaring `credentialScope` changes, a sensitive prop that is in use under the new configuration has to be sent again or emptied — sent as the mask or left out, the update is refused — and one the configuration no longer uses is removed.\n\nThe same rules hold for every caller, `manage:system` included; what a target may reach beyond its own configuration is decided by the `storageAllow*` security settings (`PUT /system/security`).\n\nA prop declaring `localPath: data` is refused when it is not a folder of its own inside the wiki data directory — not the directory itself, not inside the `cache` or `secure` folders the wiki keeps for itself, not under a folder whose name starts with a dot, and not the same as, inside or around a folder another storage target uses on any site. With `storageAllowExternalPaths` on it may be outside the data directory too, but never the installation folder, inside it or around it, nor around the data directory. A prop declaring `localPath: credential` can be set only while `storageAllowLocalCredentials` is on. Sending back the path that is already stored is always accepted, so a target can still be saved after a setting was turned off; the module refuses to use a path the settings no longer allow. A prop declaring `git: remote` is refused when it is not a repository on another server — an `https://`, `http://`, `ssh://` or `git://` URL, or `user@host:path`, never a path or a `file://` URL. A prop declaring `git: branch` is refused when git would not accept it as a branch name, and one declaring `pattern` when it does not match.'
      }
    }
  })
}
