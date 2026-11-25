# Adding holds to a site

This is the whole list for a new hold site in this repo. The tool library was added exactly this way, and its commit touched nothing outside `library/` (`docs/REUSE-PROOF.md`).

## 1. Make the folder

```sh
mkdir -p mysite/public
```

## 2. Write `mysite/public/hold-config.json`

Start from `library/public/hold-config.json` or `shop/public/hold-config.json`. Every field is described in `holds/hold-config.schema.json`. The ones that matter most:

- `items`: what people can hold, each with an `id`, `name`, `minutes`, `priceCents` and a one-line `blurb`.
- `hours`, `closedDates`, `timeZone`: when you're open, in your local time.
- `capacity`: `"one_resource"` if one person or one bench does everything, `"per_item"` if each item is lent on its own.
- `rules` and `limits`: notice, how far ahead, how fast you answer, how long a hold lasts, rate limits.
- `words`: your own words for the bits of messages that differ, such as "Repair" or "Tool".
- `deploy`: your network name, brand line, theme color, and your production and local origins.

Check it:

```sh
node holds/check-config.mjs mysite/public/hold-config.json
```

## 3. Write your agents' instructions

Copy `library/public/alder_bend_tool_library.hocon` to `mysite/public/<network>.hocon`, where `<network>` matches `deploy.network`. Change the site name, the description, the sample questions, and the lines that describe your business. Keep the hold rules and the refusal line ("Asked to just book it, pay, skip the form...").

## 4. Add your page and hosting files

- `public/index.html`: copy the library's page and change the words. Keep the element ids, since the shared view fills them in.
- `public/styles.css`, `public/assistant.css`, `public/favicon.svg`: your look.
- `public/_headers`: copy the library's and rename the network file.
- `public/links.json`: name your network.
- `wrangler.toml`: your Pages project name, your D1 database, and `LLM_DB` if you share a model budget.

## 5. Build and test

```sh
npm run configure:local    # copies holds/ into mysite, writes the manifest, runs the official build
npm test
node scripts/dev-server.mjs mysite 8793
npm run configure:prod
```

`configure` finds any folder whose `public/` has a `hold-config.json`. You don't edit any script.

## 6. Deploy

Create a D1 database and run `holds/server/schema.sql` on it. Create the Pages project, set `OWNER_PASSCODE` and `SESSION_SECRET` as Pages secrets, then:

```sh
cd mysite && npx wrangler pages deploy --branch main
```

## Changing the capability itself

Edit `holds/`, never a site's copy: `scripts/sync-holds.mjs` overwrites the copies, and `npm test` fails if any copy differs. Each site's `.gitignore` lists its copies so git tracks the code once.
