import raw from "../../CHANGELOG.md?raw";

export interface Section {
  title: string;
  items: string[];
}

export interface Release {
  version: string;
  date: string;
  sections: Section[];
}

export function parseChangelog(markdown: string): Release[] {
  const releases: Release[] = [];
  let release: Release | undefined;
  let section: Section | undefined;
  for (const line of markdown.split("\n")) {
    const heading = line.match(/^## \[([^\]]+)\](?: - (\d{4}-\d{2}-\d{2}))?/);
    if (heading) {
      release = { version: heading[1], date: heading[2] ?? "", sections: [] };
      releases.push(release);
      section = undefined;
      continue;
    }
    const sub = line.match(/^### (.+)/);
    if (sub && release) {
      section = { title: sub[1].trim(), items: [] };
      release.sections.push(section);
      continue;
    }
    const item = line.match(/^- (.+)/);
    if (item && section) {
      section.items.push(item[1].trim());
    }
  }
  return releases;
}

export const releases = parseChangelog(raw);
export const latest = releases[0];
