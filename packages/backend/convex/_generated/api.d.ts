/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as assistant_generation from "../assistant/generation.js";
import type * as assistant_model from "../assistant/model.js";
import type * as assistant_prompt from "../assistant/prompt.js";
import type * as assistant_proposals from "../assistant/proposals.js";
import type * as assistant_scope from "../assistant/scope.js";
import type * as assistant_threads from "../assistant/threads.js";
import type * as assistant_tools from "../assistant/tools.js";
import type * as billingLocale from "../billingLocale.js";
import type * as domain_items from "../domain/items.js";
import type * as domain_itemsSchema from "../domain/itemsSchema.js";
import type * as emailsNode from "../emailsNode.js";
import type * as gateway_crypto from "../gateway/crypto.js";
import type * as gateway_dispatch from "../gateway/dispatch.js";
import type * as gateway_http from "../gateway/http.js";
import type * as gateway_oauth from "../gateway/oauth.js";
import type * as gateway_policy from "../gateway/policy.js";
import type * as gateway_proposals from "../gateway/proposals.js";
import type * as gateway_tokens from "../gateway/tokens.js";
import type * as http from "../http.js";
import type * as items from "../items.js";
import type * as plunk from "../plunk.js";
import type * as settings from "../settings.js";
import type * as stripe from "../stripe.js";
import type * as validators from "../validators.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  "assistant/generation": typeof assistant_generation;
  "assistant/model": typeof assistant_model;
  "assistant/prompt": typeof assistant_prompt;
  "assistant/proposals": typeof assistant_proposals;
  "assistant/scope": typeof assistant_scope;
  "assistant/threads": typeof assistant_threads;
  "assistant/tools": typeof assistant_tools;
  billingLocale: typeof billingLocale;
  "domain/items": typeof domain_items;
  "domain/itemsSchema": typeof domain_itemsSchema;
  emailsNode: typeof emailsNode;
  "gateway/crypto": typeof gateway_crypto;
  "gateway/dispatch": typeof gateway_dispatch;
  "gateway/http": typeof gateway_http;
  "gateway/oauth": typeof gateway_oauth;
  "gateway/policy": typeof gateway_policy;
  "gateway/proposals": typeof gateway_proposals;
  "gateway/tokens": typeof gateway_tokens;
  http: typeof http;
  items: typeof items;
  plunk: typeof plunk;
  settings: typeof settings;
  stripe: typeof stripe;
  validators: typeof validators;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  plunk: import("@clipin/convex-plunk/_generated/component.js").ComponentApi<"plunk">;
  stripe: import("@convex-dev/stripe/_generated/component.js").ComponentApi<"stripe">;
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
  agent: import("@convex-dev/agent/_generated/component.js").ComponentApi<"agent">;
};
