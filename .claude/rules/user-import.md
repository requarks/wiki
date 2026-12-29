---
paths:
  - "backend/models/importUsers.ts"
  - "backend/api/users.ts"
  - "frontend/src/components/ImportUsersOverlay.vue"
  - "frontend/src/helpers/userImport.js"
---

# Import users

**Import Users** (Admin → Utilities, and the Import button of Admin → Users) creates many accounts at
once from CSV, a spreadsheet selection, JSON or bare addresses. The browser reads the source
(`helpers/userImport.js`) and sends rows a batch at a time to `POST /users/import`, which decides what
each comes to. `manage:system`, as every import is.

- **Check and Import are one code path.** `usersImporter.plan` works out every row and writes nothing;
  `dryRun` answers with it, and an import carries it out (`apply`). A new rule about a row goes in
  `plan`, never in the browser, or the two would disagree. The one thing the browser decides is an
  address given twice, since the server only sees a batch.
- **A bad row never refuses the request.** That is why the row schema only types its fields, and
  addresses, lengths and time zones are checked in `plan`, each with a `UserImportReason` translated
  under `admin.utilities.usersImport.reason`. Options that could work for no row (`assertOptions`) are
  refused whole, on the check as well.
- **An existing account is never changed beyond being given groups**, and that only with
  `existing: 'addGroups'`. This is what makes sending a file again safe, which is how a stopped or
  failed import is resumed.
- **Generated passwords are made in the browser**, not by the server. The report is their only copy, so
  the browser has to hold them before the request goes: an answer lost with the connection would
  otherwise leave accounts whose password nobody ever saw. Rows sent when a request fails are reported as
  `unknown`, with their password. Nothing logs or stores one, and the welcome email never carries one.
- **An invitation is a `resetPwd` token that lasts 7 days** (`INVITE_VALIDITY_HOURS`, also stated in
  `mail.welcome.invite.expiry`), opened by the login page's `?reset=` screen like any reset link. The
  account is given a random password nobody knows, because `requestPasswordReset` and `resetPassword`
  only serve an account that has one: that is what lets the user ask for another link later.
- **Three failed emails in a row halt a batch** (`isHalted`), and the screen stops there. An account
  whose email failed is kept, as `POST /users` keeps it.
- Groups are matched by name ignoring case and never created. Guests is refused. The elevated-group guard
  is asked about the groups an import ADDS, in the route, since it is about the caller.
- Each account is its own `createUser` / `updateUser` audit entry, with `meta.isImport`, and fires
  `user:join` like any other.
