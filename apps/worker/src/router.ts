import {
  accountDeleteV1Path,
  appConfigV1Path,
  aiProbeV1Path,
  aiProbeV2Path,
  aiReadyV1Path,
  aiReadyV1SuccessSchema,
  aiRecommendV1Path,
  aiRecommendV2Path,
  aiV1ErrorSchema,
  appConfigV1ErrorSchema,
  healthV1Path,
  healthV1SuccessSchema,
  feedbackV1Path,
  feedbackV1ErrorSchema,
  weatherV1Path,
  weatherV2Path,
  placeSearchV1Path,
  type AiV1ErrorCode,
} from '@kuyara/contracts';

import { createErrorResponse, jsonHeaders } from './json-response.ts';

/**
 * The structural subset of the runtime's `ExecutionContext` the handlers use. Always call
 * `ctx.waitUntil(...)` on the object: a destructured `waitUntil` loses `this` and throws
 * "Illegal invocation" in workerd.
 */
export type ExecutionContext = Readonly<{
  waitUntil(promise: Promise<unknown>): void;
}>;
export type Handler = (request: Request, ctx: ExecutionContext) => Promise<Response>;
type Dependencies = Readonly<{
  weatherHandler: Handler;
  placeSearchHandler: Handler;
  accountDeleteHandler: Handler;
  feedbackHandler: Handler;
  aiHandler: Handler;
  probeHandler: Handler;
  probeV2Handler: Handler;
  appConfigHandler: Handler;
  aiReady: boolean;
}>;

const errorResponse = createErrorResponse<AiV1ErrorCode>(aiV1ErrorSchema);
// The failure each route's own contract lists for what it cannot name: feedback and app config
// have no `internal_error`, only `unavailable`.
const unexpectedFailure: Readonly<Record<string, () => Response>> = {
  [feedbackV1Path]: () => createErrorResponse<'unavailable'>(feedbackV1ErrorSchema)(503, 'unavailable'),
  [appConfigV1Path]: () => createErrorResponse<'unavailable'>(appConfigV1ErrorSchema)(503, 'unavailable'),
};

export function createRouter({
  weatherHandler,
  placeSearchHandler,
  accountDeleteHandler,
  feedbackHandler,
  aiHandler,
  probeHandler,
  probeV2Handler,
  appConfigHandler,
  aiReady,
}: Dependencies): Handler {
  const route = async (request: Request, ctx: ExecutionContext): Promise<Response> => {
    const pathname = new URL(request.url).pathname;
    if (pathname === placeSearchV1Path) return placeSearchHandler(request, ctx);
    if (pathname === accountDeleteV1Path) return accountDeleteHandler(request, ctx);
    if (pathname === feedbackV1Path) return feedbackHandler(request, ctx);
    if (pathname === weatherV1Path || pathname === weatherV2Path) {
      return weatherHandler(request, ctx);
    }
    if (pathname === aiRecommendV1Path || pathname === aiRecommendV2Path) {
      return aiHandler(request, ctx);
    }
    if (pathname === aiProbeV1Path) return probeHandler(request, ctx);
    if (pathname === aiProbeV2Path) return probeV2Handler(request, ctx);
    if (pathname === appConfigV1Path) return appConfigHandler(request, ctx);

    if (pathname === healthV1Path) {
      if (request.method !== 'GET') {
        return errorResponse(405, 'method_not_allowed', { Allow: 'GET' });
      }
      const body = healthV1SuccessSchema.parse({ data: { status: 'ok' } });
      return Response.json(body, { status: 200, headers: jsonHeaders });
    }

    if (pathname === aiReadyV1Path) {
      if (request.method !== 'GET') {
        return errorResponse(405, 'method_not_allowed', { Allow: 'GET' });
      }
      const body = aiReadyV1SuccessSchema.parse({
        data: { status: aiReady ? 'ready' : 'not_configured' },
      });
      return Response.json(body, { status: 200, headers: jsonHeaders });
    }

    return errorResponse(404, 'not_found');
  };

  // An unexpected throw answers with the stable envelope instead of workerd's HTML error page.
  // The log keeps the route and a fixed class word only: a message, or a name any code can set,
  // can quote a provider response or a request value.
  return async (request, ctx) => {
    try {
      return await route(request, ctx);
    } catch (error) {
      const pathname = new URL(request.url).pathname;
      console.warn({
        event: 'route_threw',
        route: pathname,
        error: errorClass(error),
      });
      return unexpectedFailure[pathname]?.() ?? errorResponse(500, 'internal_error');
    }
  };
}

const builtInErrors = [TypeError, RangeError, SyntaxError, ReferenceError] as const;

function errorClass(error: unknown): string {
  const builtIn = builtInErrors.find((type) => error instanceof type);
  if (builtIn) return builtIn.prototype.name;
  return error instanceof Error ? 'Error' : 'other';
}
