import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
type Options = { root: string; apiTarget: string; required?: boolean };
export function createStaticCareersMiddleware(options: Options): (request: IncomingMessage, response: ServerResponse, next: () => void) => Promise<void>;
export function staticCareers(options: Options): Plugin;
