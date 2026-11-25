import { handleLlm } from "../../server/llm.js";

export const onRequest = (context) => handleLlm(context.request, context.env);
