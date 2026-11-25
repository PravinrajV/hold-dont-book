// The one place the hold capability reads its site's settings. Each site writes its own
// public/hold-config.json (see holds/hold-config.schema.json); every other module of the
// capability imports it from here, so no rule or wording is copied into the code.
import config from "../hold-config.json" with { type: "json" };

export default config;
