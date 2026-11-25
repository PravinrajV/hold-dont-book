// The desk's own site-funded router: the same code as the shop's, on the desk's origin,
// so a shop network loaded here runs on the desk's router and the shop sees no model call.
import { handleLlm } from "../../../holds/server/llm.js";

export const onRequest = (context) => handleLlm(context.request, context.env);
