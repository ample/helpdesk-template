# Helpdesk

A shared help desk your team can deploy to Netlify in one click.

One GitHub project. One Netlify site. One long-lived Node.js process.

[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/ample/helpdesk-template)

Questions come in, your team works them in one queue, and replies go out.
Everyone looking at the queue sees the same thing at the same time. A change in
one browser shows up in every other open browser without a refresh.

## Deploy to Netlify

Click the button above. Netlify creates the site and provisions a Postgres
database, and the app picks up `NETLIFY_DB_URL` automatically. The server
creates its tables on first start, so there is no separate database setup step.

The deployed app is open by default. To turn on staff sign-in, set both
`SESSION_SECRET` and `STAFF_PASSWORD` in the site's environment variables.

## What's included

- A ticket queue with status, category, and priority filters, plus search.
- Dedicated ticket pages at `#/tickets/<id>`: full-width conversation, replies,
  an activity trail, ticket properties with edit-on-demand, and a copyable
  read-only share link. Hash routes need no rewrite rules and leave the server's
  `/api/*` and `/live-api/*` paths untouched.
- A simple form for submitting a new ticket.
- Queue counts and stats.
- Read-only automation rules.
- A shareable viewer link (`#/view/<code>`), or a viewer pass entered as the
  first 8 characters of a ticket id, for one-ticket read-only access without an
  account.
- Live updates across every open window.

## How it's organized

- `public/` is a static single-page app: HTML, CSS, and vanilla JavaScript.
- `netlify/server/index.mjs` is the backend. It owns every `/api/*` route and
  holds the WebSocket connections.
- `db/schema.sql` runs on startup and creates the tables if they aren't already
  there.
- `netlify.toml` sets the publish directory to `public` and pins Node.js 24.

Static files and the server are served from the same Netlify site, powered by
[Netlify Server](https://docs.netlify.com/build/server/).

## Real-time updates

Every write through `/api/*` publishes a snapshot to all open WebSocket
clients. Each tab refetches its own data, so a change made in one window shows
up in every other window without a refresh. A 2-second digest poll runs in the
background as a safety net for changes made directly in the database.

## Run it locally

```bash
npm install
netlify dev
```

Point `DATABASE_URL` (or `NETLIFY_DB_URL`) at any Postgres database. The server
creates its tables on first start.
