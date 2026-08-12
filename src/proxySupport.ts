/**
 * Node's built-in fetch (undici) does NOT read HTTP_PROXY/HTTPS_PROXY env
 * vars on its own, unlike curl or most HTTP clients — it'll just fail
 * outright behind a corporate/sandbox proxy. Since this codebase leans on
 * global fetch everywhere (onboarding crawl, connectors, audit, `blg site
 * preview` + `blg audit` against localhost), wire up a dispatcher when a
 * proxy is configured. Import this once, first, in the CLI entrypoint.
 *
 * Uses EnvHttpProxyAgent specifically, not a plain ProxyAgent pointed at
 * one proxy URL: EnvHttpProxyAgent also honors NO_PROXY/no_proxy, which
 * matters concretely here — without it, `blg audit http://localhost:8787`
 * gets routed through the external proxy too and fails outright, even
 * though curl (which does respect NO_PROXY) reaches the same URL fine.
 */
import { EnvHttpProxyAgent, setGlobalDispatcher } from "undici";

const hasProxyConfigured =
  process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;

if (hasProxyConfigured) {
  setGlobalDispatcher(new EnvHttpProxyAgent());
}
