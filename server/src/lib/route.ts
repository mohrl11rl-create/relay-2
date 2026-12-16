/**
 * One declaration per endpoint drives auth, validation AND the OpenAPI document,
 * so the API docs cannot drift away from the code.
 */
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { verifyAccessToken } from './tokens.js';
import { unauthorized } from './errors.js';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
interface Spec<B extends z.ZodType, Q extends z.ZodType> {
  method: Method;
  path: string;
  summary: string;
  public?: boolean;
  body?: B;
  query?: Q;
  use?: RequestHandler[];
  handler: (ctx: {
    req: Request; res: Response; userId: string;
    params: Record<string, string>; body: z.infer<B>; query: z.infer<Q>;
  }) => Promise<unknown>;
}

export const api = Router();
const registry: Spec<any, any>[] = [];
const uuid = z.uuid();
const bigintId = z.string().regex(/^\d{1,18}$/);

export function route<B extends z.ZodType, Q extends z.ZodType>(spec: Spec<B, Q>) {
  registry.push(spec);
  const auth: RequestHandler = (req, _res, next) => {
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    if (!token) throw unauthorized();
    req.userId = verifyAccessToken(token).userId;
    next();
  };
  api[spec.method](spec.path, ...(spec.public ? [] : [auth]), ...(spec.use ?? []), async (req, res) => {
    const params = req.params as Record<string, string>;
    // Reject malformed ids early instead of letting the database raise a 500.
    for (const [key, value] of Object.entries(params)) {
      if (key === 'emoji') continue;
      (key === 'messageId' || key === 'notificationId' ? bigintId : uuid).parse(value);
    }
    const body = spec.body ? spec.body.parse(req.body ?? {}) : undefined;
    const query = spec.query ? spec.query.parse(req.query) : undefined;
    const result = await spec.handler({ req, res, userId: req.userId!, params, body: body as any, query: query as any });
    if (!res.headersSent) result === undefined ? res.status(204).end() : res.json(result);
  });
}

declare global {
  namespace Express { interface Request { userId?: string } }
}

export function openApiDocument() {
  const paths: Record<string, any> = {};
  const jsonSchema = (s: z.ZodType) => z.toJSONSchema(s, { io: 'input', unrepresentable: 'any' });
  for (const r of registry) {
    const path = '/api' + r.path.replace(/:(\w+)/g, '{$1}');
    const parameters: any[] = [...r.path.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    if (r.query) {
      const q: any = jsonSchema(r.query);
      for (const [name, schema] of Object.entries(q.properties ?? {})) {
        parameters.push({ name, in: 'query', required: q.required?.includes(name) ?? false, schema });
      }
    }
    (paths[path] ??= {})[r.method] = {
      summary: r.summary,
      tags: [r.path.split('/')[1]],
      security: r.public ? [] : [{ bearer: [] }],
      parameters,
      ...(r.body && { requestBody: { content: { 'application/json': { schema: jsonSchema(r.body) } } } }),
      responses: { '200': { description: 'OK' }, '204': { description: 'No content' }, default: { description: '{ "error": string }' } },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'Relay Chat API', version: '1.0.0' },
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
    paths,
  };
}
