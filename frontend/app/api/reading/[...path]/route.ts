import { makeProxyHandlers } from "@/lib/bff-proxy";

// /api/reading/<anything> -> Django /api/v1/reading/<anything>
const handlers = makeProxyHandlers("reading");

export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
