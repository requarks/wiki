import type { FastifyInstance } from 'fastify'

export async function registerSchemas(app: FastifyInstance): Promise<void> {
  /**
   * SITE
   */
  app.addSchema({
    $id: 'Site',
    type: 'object',
    properties: {
      id: {
        type: 'string',
        format: 'uuid'
      },
      hostname: {
        type: 'string',
        format: 'hostname'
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
      company: {
        type: 'string'
      },
      contentLicense: {
        type: 'string'
      },
      footerExtra: {
        type: 'string'
      },
      banner: {
        type: 'object',
        description:
          'A notice shown above the contents of every page of this site, styled as a caution admonition. The content is markdown, and is rendered by the app rather than stored as HTML.',
        properties: {
          isEnabled: {
            type: 'boolean'
          },
          title: {
            type: 'string',
            maxLength: 255
          },
          content: {
            type: 'string',
            maxLength: 8192
          }
        }
      },
      maintenance: {
        type: 'object',
        description:
          "The site's maintenance mode, set beside the site-wide banner. `readonly` keeps the site readable but refuses every change to it; `restricted` closes it, the app showing a maintenance page with the banner's title and contents in place of every screen but the login, and the server answering 503 for everything but signing in. Neither applies to a requester holding `manage:system` or belonging to one of `bypassGroups`.\n\n`isBypassed` is computed per request: whether the CALLER is let through. `bypassGroups` is only returned to a caller holding `manage:sites`.",
        properties: {
          mode: {
            type: 'string',
            enum: ['off', 'readonly', 'restricted']
          },
          bypassGroups: {
            type: 'array',
            items: { type: 'string', format: 'uuid' }
          },
          isBypassed: {
            type: 'boolean'
          }
        }
      },
      cookieConsent: {
        type: 'object',
        description:
          'A cookie consent banner shown to every reader of this site until they answer it. Off by default: the wiki itself sets only its session cookie, which is strictly necessary. When the site serves analytics (`hasAnalytics`), the banner offers necessary cookies only or necessary plus tracking, and the analytics tags are left out of the document for any reader who has not accepted tracking. The message is markdown, rendered by the app.',
        properties: {
          isEnabled: {
            type: 'boolean'
          },
          message: {
            type: 'string',
            maxLength: 8192
          }
        }
      },
      hasAnalytics: {
        type: 'boolean',
        description:
          'Whether this site serves any analytics tag — at least one provider under Admin → Analytics is enabled with its required fields filled. Computed, never stored: what the cookie consent banner offers a choice about.'
      },
      pageExtensions: {
        type: 'array',
        items: {
          type: 'string'
        }
      },
      showAiBadge: {
        type: 'boolean',
        description:
          'Whether a page version an AI assistant wrote through the MCP server is marked with an AI badge, in page history and on the page. Instance-wide (Admin → MCP), carried here because it is drawn per page. Which versions an assistant wrote is recorded either way — see `via` on a history entry.'
      },
      colorizeBrokenLinks: {
        type: 'boolean',
        description:
          'Whether links to pages that do not exist are drawn in red. Display only: every saved render marks those links with the `is-broken-link` class either way, and this decides whether the page view colours them.'
      },
      discoverable: {
        type: 'boolean'
      },
      defaults: {
        type: 'object',
        properties: {
          tocDepth: {
            type: 'object',
            properties: {
              min: {
                type: 'number'
              },
              max: {
                type: 'number'
              }
            }
          }
        }
      },
      features: {
        type: 'object',
        properties: {
          backlinks: {
            type: 'boolean',
            description:
              'Whether a page shows what links to it. Off hides the Links tab across the site and closes the route behind it; a page can still opt out on its own with `allowBacklinks`. Nothing about how links are recorded changes either way — the table is written by every save regardless, so turning this back on shows a list rather than an empty tab.'
          },
          browse: {
            type: 'boolean'
          },
          collaborativeEditing: {
            type: 'boolean'
          },
          ratingsMode: {
            type: 'string',
            enum: ['off', 'stars', 'thumbs'],
            description:
              'Whether readers may rate pages, and on which scale. Off by default. A page can still opt out on its own with `allowRatings`; only a logged in reader who may read the page can rate it.'
          },
          comments: {
            type: 'boolean',
            description:
              'Whether this site has comments at all. Which provider handles them is `comments.provider`; this turns every one of them off without losing that choice, and a page can still opt out on its own with `allowComments`.'
          },
          dataRooms: {
            type: 'boolean',
            description:
              'Whether this site has data rooms: temporary, private spaces at `/p/<key>` where a few people, external ones included, share files and write documents together, apart from the wiki. Off by default. Who may create one is the `write:datarooms` page permission, granted per site in its primary locale; who may open one is up to each room. Needs `collaborativeEditing` as well. Turning it off closes every room and deletes none, though they still expire.'
          },
          glossary: {
            type: 'boolean',
            description:
              'Whether this site has a glossary. On by default. Off hides it everywhere — the Library menu has no Glossary row and the glossary routes answer as though there were no terms — and keeps every term for when it is turned back on. Who may read it is the `read:glossary` page permission, and who may edit it `manage:glossary`, both granted per locale.'
          },
          glossaryAutoLink: {
            type: 'boolean',
            description:
              'Whether terms are linked to the glossary where they occur in page text, in the reader’s browser. On by default; does nothing while `glossary` is off. A term can opt out with its own `autoLink`, and a page with `allowGlossaryLinks`. A link written by hand to `?glossary=<term>` is shown either way.'
          },
          lastEditedBy: {
            type: 'boolean',
            description:
              'Whether a page may show who last edited it, in its sidebar. A page can still opt out on its own with `showLastEditedBy`.'
          },
          liveNotes: {
            type: 'boolean',
            description:
              'Whether this site has live notes: markdown documents written together in real time at `/n/<key>` by whoever holds the URL, and kept with a history of revisions. On by default. Who may open one is the `read:notes` page permission and who may create and write in one `write:notes`, both granted per site, in its primary locale; a guest may be granted the first and never the second. Needs `collaborativeEditing` as well, since a note is a collaboration room that keeps its contents; with that off, notes are unreachable but kept.'
          },
          listFolderChildren: {
            type: 'boolean',
            description:
              'Whether a path with no page of its own but pages under it lists them, under the notice that the page does not exist. On by default. Only the entries the user may read are listed — the same answer `/tree/browse` gives, which this also opens to readers while the `browse` feature is off.'
          },
          notifications: {
            type: 'boolean',
            description:
              'Whether this site sends notifications at all — in-app or by email. Off, nothing that happens on the site is recorded for anybody, emails already waiting are dropped, and the inbox is hidden; entries already there are kept for when it is turned back on. What each person receives is theirs to choose, under Profile → Notifications.'
          },
          reasonForChange: {
            type: 'string',
            enum: ['off', 'optional', 'required']
          },
          search: {
            type: 'boolean'
          }
        }
      },
      comments: {
        type: 'object',
        description:
          'What a browser is told about this site’s comments, and all it is told: which provider is selected, and — for a third-party one — the markup to mount under the article. Built by `models/comments.ts`; the stored configuration behind it is not serialized anywhere, because the built-in provider’s holds an Akismet key.',
        properties: {
          provider: {
            type: 'string',
            description:
              'Key of the selected provider, or an empty string when this site has comments turned off — which is also the answer for a provider that is selected but not finished being configured.'
          },
          isBuiltIn: {
            type: 'boolean',
            description:
              'Whether the provider is the wiki’s own. Only for that one is the Talk tab drawn beside the article; every other provider is mounted under it.'
          },
          code: {
            type: 'object',
            description:
              'The third-party markup, with everything but the page placeholders already substituted. Empty for the built-in provider.',
            properties: {
              head: { type: 'string' },
              main: { type: 'string' },
              body: { type: 'string' }
            }
          },
          cooldownSeconds: {
            type: 'integer',
            description:
              'How long the composer makes a reader wait between two comments. Built-in only, and 0 when there is no cooldown.'
          },
          maxLength: {
            type: 'integer',
            description: 'The longest a comment may be, in characters of markdown source.'
          }
        }
      },
      dataRooms: {
        type: 'object',
        description:
          'What a data room on this site may be. Applies when one is created or extended: changing it changes no existing room.',
        properties: {
          defaultLifetimeDays: {
            type: 'integer',
            minimum: 1,
            maximum: 3650,
            description: 'How long a new room lasts unless its creator picks something else.'
          },
          maxLifetimeDays: {
            type: 'integer',
            minimum: 1,
            maximum: 3650,
            description:
              'The furthest ahead an expiry can be set, counted from the moment it is set.'
          },
          allowNeverExpire: {
            type: 'boolean',
            description: 'Whether a room may be given no expiry at all.'
          },
          maxRoomSize: {
            type: 'integer',
            minimum: 1048576,
            description:
              'How much one room may hold, in bytes. Lowering it deletes nothing: a room over it takes no more files until it is back under.'
          }
        }
      },
      uploads: {
        type: 'object',
        properties: {
          conflictBehavior: {
            type: 'string',
            description:
              'What an upload does about a file already at the name it wants: replace it in place, refuse the upload, or store the arrival as the next free `name-1.ext`.',
            enum: ['overwrite', 'reject', 'new']
          },
          pastedDestination: {
            type: 'string',
            maxLength: 2048,
            description:
              "Where a file pasted or dropped into the editor is filed when the page is saved. Empty is the page's own folder. A relative path is a folder under it — `assets` files them in `<page folder>/assets`. A path starting with `/` is from the site root, so every page's pasted files land in the one place. Missing folders are created on the first upload. Normalized on save: doubled slashes and `.`/`..` segments go, and a leading slash is kept because it is what tells the two apart."
          }
        }
      },
      logoUrl: {
        type: 'string'
      },
      logoText: {
        type: 'boolean'
      },
      sitemap: {
        type: 'boolean'
      },
      robots: {
        type: 'object',
        properties: {
          index: {
            type: 'boolean'
          },
          follow: {
            type: 'boolean'
          }
        }
      },
      auth: {
        type: 'object',
        description: 'Login experience for this site. Redirects can be overridden per group.',
        properties: {
          autoLogin: {
            type: 'boolean'
          },
          bypassUnauthorized: {
            type: 'boolean'
          },
          hideLocal: {
            type: 'boolean'
          },
          loginRedirect: {
            type: 'string',
            maxLength: 255
          },
          welcomeRedirect: {
            type: 'string',
            maxLength: 255
          },
          logoutRedirect: {
            type: 'string',
            maxLength: 255
          }
        }
      },
      authStrategies: {
        type: 'array',
        description: 'Which authentication strategies this site offers, in display order.',
        items: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              format: 'uuid'
            },
            order: {
              type: 'integer',
              minimum: 0
            },
            isVisible: {
              type: 'boolean'
            }
          }
        }
      },
      locales: {
        type: 'object',
        properties: {
          primary: {
            type: 'string'
          },
          active: {
            type: 'array',
            items: {
              type: 'string'
            }
          },
          forcePrefix: {
            type: 'boolean'
          },
          showMenu: {
            type: 'boolean',
            description:
              'Whether the sidebar offers a locale selector to switch between the active locales.'
          }
        }
      },
      navigation: {
        type: 'object',
        description:
          'How the navigation menus of this site follow changes to its content. All on for a new site; a site that predates them has them off.',
        properties: {
          addPagesToParentMenu: {
            type: 'boolean',
            description:
              "Add a link to a new page to the menu owned by its folder — the locale's own menu at the site root — placed as `addPagesPlacement` says. With `createFolderMenus` as well, a new folder's menu is added there as a menu item."
          },
          addPagesPlacement: {
            type: 'string',
            enum: ['alphabetical', 'end'],
            description:
              "Where `addPagesToParentMenu` puts what it adds. `alphabetical`: among the top-level items of the menu's last section (after its last header or separator), before the first whose label sorts after the new one's — the order the navigation editor's Smart Sort gives. `end`: after every other item."
          },
          removePagesFromParentMenu: {
            type: 'boolean',
            description:
              'Remove the links to a deleted page from the menu owned by its folder, and the menu items opening a deleted folder from the menu owned by the folder above it.'
          },
          migrateLinksOnMove: {
            type: 'boolean',
            description:
              "Move a moved page's link from the menu of the folder it left to the menu of the folder it arrived in (not put back where that folder owns none), placed as `migrateLinksPlacement` says, and point every other link to it — or, for a moved or renamed folder, to anything under it — at where it now is."
          },
          migrateLinksPlacement: {
            type: 'string',
            enum: ['alphabetical', 'end'],
            description:
              "Where `migrateLinksOnMove` puts what it carries into the menu of the folder arrived in: a moved page's link, or the menu items opening a moved folder's menu. Same choices as `addPagesPlacement`."
          },
          updateLabelsOnRename: {
            type: 'boolean',
            description:
              "Rename the links to a page, and the menu items opening a page's or folder's menu, when its title changes — those whose label was the old title exactly, and no others."
          },
          createFolderMenus: {
            type: 'boolean',
            description:
              'Give a folder an empty menu of its own (override, for it and everything under it) when it comes into existence, created on its own or along the way of something written under it.'
          },
          deleteOrphanedMenus: {
            type: 'boolean',
            description:
              "Delete, on a schedule, every menu that is not a locale's own, is the sidebar of no page or folder, and is opened by no menu item."
          },
          showParentLink: {
            type: 'boolean',
            description:
              'Show a "Go up" link at the top of every menu that is not a locale\'s root menu, to the page or folder above the one owning it — unless the menu was opened from a menu item, where "Go back" takes its place.'
          },
          showFolderPages: {
            type: 'boolean',
            description:
              'Show an "In this folder" section at the top of the sidebar of a page that has a folder of pages at its own path, listing the pages in that folder the reader may open.'
          },
          truncateItems: {
            type: 'boolean',
            description:
              'Draw every item of a sidebar menu on a single line, cutting a label too long for it short with an ellipsis. Off, a long label wraps onto as many lines as it needs.'
          },
          includeStorageOperations: {
            type: 'boolean',
            description:
              'Also run the automations for what an import or a storage sync does. Off, they run for what a person does and nothing else.'
          }
        }
      },
      assets: {
        type: 'object',
        description:
          'Which images have been uploaded for this site. The images themselves are served from `/_site/<siteId>/<logo|favicon|loginBg>`, which falls back to the built-in default wherever the flag is false.',
        properties: {
          logo: {
            type: 'boolean'
          },
          logoMail: {
            type: 'boolean',
            description:
              "Whether the logo has a PNG copy for the site's emails, which is made when it is uploaded and needs the Sharp extension."
          },
          favicon: {
            type: 'boolean'
          },
          loginBg: {
            type: 'boolean'
          }
        }
      },
      editors: {
        type: 'object',
        description:
          'Per-editor state. `config` is free-form and specific to each editor implementation.',
        properties: {
          asciidoc: {
            type: 'object',
            properties: {
              isActive: {
                type: 'boolean'
              },
              config: {
                type: 'object',
                additionalProperties: true
              }
            }
          },
          base: {
            type: 'object',
            properties: {
              isActive: {
                type: 'boolean'
              },
              config: {
                type: 'object',
                additionalProperties: true
              }
            }
          },
          blog: {
            type: 'object',
            properties: {
              isActive: {
                type: 'boolean'
              },
              config: {
                type: 'object',
                additionalProperties: true
              }
            }
          },
          feedback: {
            type: 'object',
            properties: {
              isActive: {
                type: 'boolean'
              },
              config: {
                type: 'object',
                additionalProperties: true
              }
            }
          },
          excalidraw: {
            type: 'object',
            properties: {
              isActive: {
                type: 'boolean'
              },
              config: {
                type: 'object',
                additionalProperties: true
              }
            }
          },
          markdown: {
            type: 'object',
            properties: {
              isActive: {
                type: 'boolean'
              },
              config: {
                type: 'object',
                additionalProperties: true
              }
            }
          },
          redirect: {
            type: 'object',
            properties: {
              isActive: {
                type: 'boolean'
              },
              config: {
                type: 'object',
                additionalProperties: true
              }
            }
          },
          visual: {
            type: 'object',
            properties: {
              isActive: {
                type: 'boolean'
              },
              config: {
                type: 'object',
                additionalProperties: true
              }
            }
          }
        }
      },
      theme: {
        type: 'object',
        properties: {
          dark: {
            type: 'boolean'
          },
          codeBlocksTheme: {
            type: 'string',
            description:
              'Name of a highlight.js stylesheet, e.g. `github-dark`. Used in the light theme and on paper.',
            maxLength: 255
          },
          codeBlocksThemeDark: {
            type: 'string',
            description: 'The same as `codeBlocksTheme`, in the dark theme.',
            maxLength: 255
          },
          colorPrimary: {
            type: 'string',
            format: 'hexcolor'
          },
          colorSecondary: {
            type: 'string',
            format: 'hexcolor'
          },
          colorAccent: {
            type: 'string',
            format: 'hexcolor'
          },
          colorHeader: {
            type: 'string',
            format: 'hexcolor'
          },
          colorHeaderText: {
            type: ['string', 'null'],
            format: 'hexcolor',
            description:
              'Color of the text and icons on the header. Null picks black or white, whichever contrasts better with `colorHeader`.'
          },
          colorSidebar: {
            type: 'string',
            format: 'hexcolor'
          },
          colorSidebarText: {
            type: ['string', 'null'],
            format: 'hexcolor',
            description:
              'Color of the text and icons on the sidebar. Null picks black or white, whichever contrasts better with `colorSidebar`.'
          },
          colorLink: {
            type: ['string', 'null'],
            format: 'hexcolor',
            description:
              'Color of the links in page content, in the light theme. Null is automatic: `colorPrimary`.'
          },
          colorLinkDark: {
            type: ['string', 'null'],
            format: 'hexcolor',
            description:
              'The same as `colorLink`, in the dark theme, where `colorPrimary` is lightened.'
          },
          colorHeading: {
            type: ['string', 'null'],
            format: 'hexcolor',
            description:
              'Color of the headings in page content, in the light theme. Null is automatic: `colorPrimary` for a top-level heading and the color of the text for the others.'
          },
          colorHeadingDark: {
            type: ['string', 'null'],
            format: 'hexcolor',
            description:
              'The same as `colorHeading`, in the dark theme, where `colorPrimary` is lightened.'
          },
          colorTableHeader: {
            type: ['string', 'null'],
            format: 'hexcolor',
            description:
              'The background of the header row of tables in page content, in the light theme. Null is automatic: a near-black.'
          },
          colorTableHeaderDark: {
            type: ['string', 'null'],
            format: 'hexcolor',
            description: 'The same as `colorTableHeader`, in the dark theme.'
          },
          colorPageHeader: {
            type: ['string', 'null'],
            format: 'hexcolor',
            description:
              'The background of the page header and the breadcrumbs, in the light theme. Null is automatic: a near-white in the light theme, a near-black in the dark.'
          },
          colorPageHeaderDark: {
            type: ['string', 'null'],
            format: 'hexcolor',
            description: 'The same as `colorPageHeader`, in the dark theme.'
          },
          colorFooter: {
            type: ['string', 'null'],
            format: 'hexcolor',
            description:
              'The background of the footer, in the light theme. Null is automatic: a light grey in the light theme, a near-black in the dark.'
          },
          colorFooterDark: {
            type: ['string', 'null'],
            format: 'hexcolor',
            description: 'The same as `colorFooter`, in the dark theme.'
          },
          colorFooterText: {
            type: ['string', 'null'],
            format: 'hexcolor',
            description:
              'Color of the text in the footer, in the light theme. Null is automatic: a grey, or black or white on a footer color that was picked.'
          },
          colorFooterTextDark: {
            type: ['string', 'null'],
            format: 'hexcolor',
            description: 'The same as `colorFooterText`, in the dark theme.'
          },
          colorPositive: {
            type: ['string', 'null'],
            format: 'hexcolor',
            description:
              'Color of what succeeded, and of actions that save or confirm. Null is automatic: green.'
          },
          colorNegative: {
            type: ['string', 'null'],
            format: 'hexcolor',
            description:
              'Color of errors, and of actions that delete or discard. Null is automatic: red.'
          },
          injectCSS: {
            type: 'string'
          },
          injectHead: {
            type: 'string'
          },
          injectBody: {
            type: 'string'
          },
          contentWidth: {
            type: 'string',
            enum: ['centered', 'full']
          },
          sidebarPosition: {
            type: 'string',
            enum: ['off', 'left', 'right']
          },
          tocPosition: {
            type: 'string',
            enum: ['off', 'left', 'right']
          },
          invertPositionsForRtl: {
            type: 'boolean',
            description:
              'Swap the sides of the sidebar and of the table of contents on a right-to-left locale: one set to the left is drawn on the right, and the other way round.'
          },
          showPrintBtn: {
            type: 'boolean'
          },
          showPageProgress: {
            type: 'boolean',
            description:
              'Draw a thin progress bar along the top of the viewport while a page loads.'
          },
          pageTransitions: {
            type: 'boolean',
            description:
              'Cross-fade between pages, and between the views of a page, where the browser supports view transitions.'
          },
          underlineLinks: {
            type: 'boolean',
            description:
              "Underline every link in page content for every reader of the site, regardless of what each reader's own Underline Links setting says."
          },
          collapseHeaderOnScroll: {
            type: 'boolean',
            description:
              "Collapse the breadcrumbs and shrink the page header while scrolling down a page on a desktop, for every reader of the site, regardless of what each reader's own Collapse Header on Scroll setting says. On a phone or a tablet the header always collapses."
          },
          baseFont: {
            type: 'string'
          },
          contentFont: {
            type: 'string'
          }
        }
      }
    }
  })
}
