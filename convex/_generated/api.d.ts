/* eslint-disable */
import type { ApiFromModules, FilterApi, FunctionReference } from "convex/server";
import type * as automation from "../automation.js";
import type * as http from "../http.js";
import type * as lib_audit from "../lib/audit.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_dates from "../lib/dates.js";
import type * as lib_hmac from "../lib/hmac.js";
import type * as loans from "../loans.js";
import type * as notify from "../notify.js";
import type * as seed from "../seed.js";
import type * as tools from "../tools.js";
import type * as users from "../users.js";
declare const fullApi: ApiFromModules<{
  "automation": typeof automation;
  "http": typeof http;
  "lib/audit": typeof lib_audit;
  "lib/auth": typeof lib_auth;
  "lib/dates": typeof lib_dates;
  "lib/hmac": typeof lib_hmac;
  "loans": typeof loans;
  "notify": typeof notify;
  "seed": typeof seed;
  "tools": typeof tools;
  "users": typeof users;
}>;
export declare const api: FilterApi<typeof fullApi, FunctionReference<any, "public">>;
export declare const internal: FilterApi<typeof fullApi, FunctionReference<any, "internal">>;
export declare const components: {};
