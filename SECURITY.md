# Security Policy

## Supported Versions

Security fixes are applied to the `main` branch and latest tagged release.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report suspected vulnerabilities privately using GitHub Security Advisories
(the **Security → Report a vulnerability** button on this repository).

Please include:

- A clear description of the vulnerability and its potential impact.
- Step-by-step reproduction instructions or a minimal proof of concept.
- The affected endpoint, component, or configuration.

We aim to acknowledge reports within 48 hours and provide a remediation timeline once
the issue is reproduced.

## Production Deployment Checklist

Before exposing OpenSafety to a network:

1. Set `NODE_ENV=production`.
2. Set `JWT_SECRET` and `ENCRYPTION_KEY` to independent random strings of at least 32 characters (startup refuses to boot in production otherwise).
3. Set `PUBLIC_ORIGIN` to the exact HTTPS origin of your deployment (required for OIDC `redirect_uri` and QR labels).
4. Set `TRUST_PROXY=1` **only** when running behind a trusted reverse proxy that strips/sets `X-Forwarded-For` and `X-Forwarded-Host`.
5. Keep `ALLOW_PRIVATE_WEBHOOKS=0`.
6. Use PostgreSQL (`DB_DRIVER=postgres`) and Redis (`REDIS_URL`) for multi-instance deployments, and run the background worker (`bun run worker`) alongside the API.
7. Enable HTTPS termination at your reverse proxy or load balancer so `Secure` session cookies and HSTS work end to end.
