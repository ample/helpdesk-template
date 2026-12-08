# Helpdesk — a single-site Netlify Server template

One GitHub project. One Netlify site. One long-lived Node.js process.

[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/ample/helpdesk-template)

## Why it is built this way

Netlify Server and a full-stack framework adapter cannot share a site. A framework
such as Next.js registers a catch-all function that Netlify evaluates **before** the
server, so the server never receives any requests
([docs](https://docs.netlify.com/build/server/)). This template therefore has no
framework at all:

- `public/` holds a plain static single-page app (HTML, CSS, vanilla JS).
- `netlify/server/index.mjs` is the entire backend — every `/api/*` route, the
  `/live-api/ws` WebSocket, the database pool, and the change broadcast.
- `db/schema.sql` is applied idempotently by the server on startup, so a fresh
  one-click deploy needs no migration step.
- `netlify.toml` sets an explicit no-op build command, `publish = "public"`,
  `NODE_VERSION = 24`, and `NETLIFY_NEXT_PLUGIN_SKIP = "true"`. There are **no
  plugins and no framework adapter**, which is what lets the server own the routes.

## Deploying into a site created from the old template

A site that previously ran the Next.js version keeps two settings in its
Netlify UI: the Essential Next.js Runtime build plugin and a `npm run build` /
`.next` build command. Both would break this static template. The repo already
handles them without any manual UI change:

- `NETLIFY_NEXT_PLUGIN_SKIP = "true"` is Netlify's documented opt-out; the plugin
  skips itself and the build proceeds.
- `netlify.toml`'s `command` and `publish` override the stale UI build settings
  (the config file takes precedence).
- No-op `build` and `db:migrate` scripts are harmless fallbacks if a site still
  invokes those npm scripts directly.

On a fresh site with none of that legacy config, all of these are no-ops.

## Real-time updates

Every write through `/api/*` immediately publishes a snapshot to all open
WebSocket clients. Each tab refetches its own data, so a change made in one
window appears in every other window without a refresh. A 2-second digest poll is
a safety net for changes made directly in the database.

## Local development

```bash
npm install
netlify dev
```

Point `DATABASE_URL` (or `NETLIFY_DB_URL`) at any Postgres database. The server
creates its tables on first start. Sign-in is optional: set both `SESSION_SECRET`
and `STAFF_PASSWORD` to enable the staff gate; with neither set, the app is open.

## What's in the box

Queue with status/category filters and search, ticket detail with edits and
replies, new-ticket submission, stats, read-only automation rules, a viewer
pass (first 8 characters of a ticket id), and live cross-window updates.

The original Next.js helpdesk had more surfaces (exports, ticket merge/split,
bulk actions, the command palette). They are not ported here; this template is
the minimal, complete single-project version.
