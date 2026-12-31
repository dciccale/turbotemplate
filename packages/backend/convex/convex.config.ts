import plunk from "@clipin/convex-plunk/convex.config.js";
import agent from "@convex-dev/agent/convex.config";
import rateLimiter from "@convex-dev/rate-limiter/convex.config";
import stripe from "@convex-dev/stripe/convex.config.js";
import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  env: {
    ASSISTANT_ENABLED: v.optional(v.string()),
    ASSISTANT_MODEL: v.optional(v.string()),
    ASSISTANT_OPENAI_API_KEY: v.optional(v.string()),
    OPENAI_API_KEY: v.optional(v.string()),
    MCP_OAUTH_ENABLED: v.optional(v.string()),
    MCP_OAUTH_WEBSITE_URL: v.optional(v.string()),
    MCP_OAUTH_RESOURCE: v.optional(v.string()),
    MCP_OAUTH_CLIENTS: v.optional(v.string()),
    MCP_API_TOKENS_ENABLED: v.optional(v.string()),
  },
});
app.use(plunk);
app.use(stripe);
app.use(rateLimiter);
app.use(agent);

export default app;
