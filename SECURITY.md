# Security Policy

## Supported Versions

Security updates are provided for the following Orbitdesk versions:

| Version | Supported          |
| ------- | ------------------ |
| `1.x`   | :white_check_mark: |
| `< 1.0` | :x:                |

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues,
discussions, or pull requests.

Instead, report vulnerabilities privately using **GitHub Private Vulnerability
Reporting (Security Advisories)** in the repository's **Security** tab:

1. Navigate to the repository on GitHub.
2. Open the **Security** tab and select **Advisories**.
3. Click **Report a vulnerability** and provide:
   - A clear description of the vulnerability and affected component(s).
   - Steps to reproduce or a minimal proof of concept.
   - Potential impact (for example, tenant isolation bypass, authentication
     bypass, or privilege escalation).

Maintainers will acknowledge receipt, assess severity, and coordinate a fix and
disclosure timeline through the private advisory.

## Security Architecture & Threat Model

For details on Orbitdesk's security controls, tenant isolation model, session
handling, and threat mitigations, see:

- [docs/SECURITY.md](./docs/SECURITY.md)
- [docs/THREAT_MODEL.md](./docs/THREAT_MODEL.md)
