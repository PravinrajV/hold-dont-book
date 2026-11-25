// A scripted stand-in for the model, so browser tests are exact and free. The visitor's
// message carries the script: steps like
//   CALL website_find_open_times {"serviceId":"flat_fix"} ;; CALL website_request_hold {...}
// An agent runs each step it has a tool for, one per model call. An agent without the
// tool hands the whole message to the agent it can delegate to (holds_desk, or the shop's
// network from the desk). When the steps run out, it answers "DONE" followed by every
// tool result it saw, so the test can read exactly what happened.
const DELEGATES = ["holds_desk", "cobble_chain_holds"];

export function parseSteps(text) {
  return String(text || "").split(";;").map((part) => part.trim()).filter((part) => part.startsWith("CALL ")).map((part) => {
    const rest = part.slice(5).trim();
    const space = rest.indexOf(" ");
    const name = space < 0 ? rest : rest.slice(0, space);
    const args = space < 0 ? {} : JSON.parse(rest.slice(space + 1));
    return { name, args };
  });
}

function textOf(content) {
  if (Array.isArray(content)) return content.map((p) => (typeof p === "string" ? p : p?.text || "")).join("");
  return content == null ? "" : String(content);
}

export function scriptedAi(log = []) {
  // log entries: {model, input}. Tests read the tool names each agent saw.
  return {
    log,
    async run(model, input) {
      log.push({ model, input });
      const tools = (input.tools || []).map((t) => t.function.name);
      const messages = input.messages;
      const lastUser = messages.map((m) => m.role).lastIndexOf("user");
      const userText = textOf(messages[lastUser]?.content);
      const after = messages.slice(lastUser + 1);
      const calls = after.flatMap((m) => m.tool_calls || []).map((c) => c.function.name);
      const results = after.filter((m) => m.role === "tool").map((m) => textOf(m.content));
      const steps = parseSteps(userText);
      const say = String(userText).split(";;").map((part) => part.trim()).find((part) => part.startsWith("SAY "));
      const done = () => ({ choices: [{ message: { role: "assistant", content: say && explicitTop(tools, steps) ? say.slice(4) : `DONE ${results.join(" || ")}` } }], usage: { neurons: 1 } });
      // Explicit mode: this agent has the first step's tool, so it runs the steps in order.
      // Otherwise it hands the whole message to its delegate once.
      const explicit = steps.length > 0 && tools.includes(steps[0].name);
      if (!explicit && calls.some((name) => DELEGATES.includes(name))) return done();
      const next = steps[results.length];
      if (next && tools.includes(next.name)) {
        return toolCall(next.name, next.args, results.length);
      }
      if (next && results.length === 0) {
        const delegate = DELEGATES.find((d) => tools.includes(d));
        if (delegate) return toolCall(delegate, { request: userText }, 0);
      }
      return done();
    },
  };
}

// SAY applies to the agent that ran the explicit steps, so a delegate's answer stays DONE.
function explicitTop(tools, steps) {
  return steps.length > 0 && tools.includes(steps[0].name);
}

function toolCall(name, args, n) {
  return {
    choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: `call_${n}_${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] } }],
    usage: { neurons: 1 },
  };
}
