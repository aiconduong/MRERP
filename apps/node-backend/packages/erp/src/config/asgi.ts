// Port of config/asgi.py: the ERP has a single (Fastify) application; ASGI and WSGI entry points are the same.
export { get_wsgi_application as get_asgi_application, application } from './wsgi.js'
