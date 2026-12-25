# Security Policy

Wiki.js is built with security in mind. We try our absolute best to deliver secure and robust applications. However, like any software, there can be security bugs, either introduced by an update or by using an attack vector that wasn't considered when designing the software.

If you find such vulnerability, it's important to disclose it in a quick and secure manner to the developers. Follow the instructions below to report a vulnerability.

## Supported Versions

| Version | Supported          | Notes |
| ------- | ------------------ | ----- |
| 3.x.x   | :white_check_mark: | All severities accepted. |
| 2.x.x   | :warning:          | Only vulnerabilities that are deemed CRITICAL will be reviewed for 2.x. |
| 1.x.x   | :x:                | Not supported. |

## Reporting a Vulnerability

**DO NOT CREATE AN ISSUE ON GITHUB** to report a potential vulnerability / security problem. Instead, submit a security advisory:

https://github.com/requarks/wiki/security/advisories/new

Include as much detail as possible, such as:
- The version(s) of Wiki.js that are impacted
- How to reproduce the vulnerability (step-by-step, screenshots or a video)
- The platform / environment it occurs on (e.g. OS version, DB type + version, etc.)
- Any potential fixes or reference code you think might be helpful in resolving the issue
- Your GitHub username if you'd like to be included as a collaborator on the private fix branch

The vulnerability will be investigated ASAP. If deemed valid, a fix will be worked on in a private branch to resolve the issue. Once a fix is available, the advisory will be published.

## Reports We Don't Accept

- Reports of vulnerabilities in npm dependencies that don't have a clear exploitable path in Wiki.js itself. Just because a library might have a vulnerability and your automated scan flagged it, it doesn't automatically make it exploitable in Wiki.js. If you can't **provide an actual exploit**, your report will be closed.
- Reports that include a list of vulnerabilities or as an attachment. Open **ONE report PER vulnerability** and put the full details in the report itself, not as an attachment. Bundling multiple reports together makes it very difficult to manage and properly address in release notes.
