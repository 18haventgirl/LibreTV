import { proxyResponse } from '../../server/proxy.js';

export const onRequest = context =>
    proxyResponse(context.request, context.env, promise => context.waitUntil(promise));
