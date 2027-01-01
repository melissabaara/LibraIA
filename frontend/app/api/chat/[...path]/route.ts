import { makeProxyHandlers } from "@/lib/bff-proxy";

// /api/chat/<anything> -> Django /api/v1/chat/<anything>
const handlers = makeProxyHandlers("chat");

export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
