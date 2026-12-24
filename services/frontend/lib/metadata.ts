import type { Metadata } from 'next';

export const APP_NAME = 'JustScan';
export const DEFAULT_APP_DESCRIPTION = 'Docker Image CVE Scanner';
export const PATHNAME_HEADER_NAME = 'x-justscan-pathname';

const UPPERCASE_WORDS = new Set(['ai', 'api', 'cve', 'id', 'kb', 'oidc', 'sso', 'ui', 'url']);

function isIdentifierSegment(value: string) {
  if (!value) return false;
  if (/^\d+$/.test(value)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(value)) return true;
  if (/^[0-9a-f]{16,}$/i.test(value)) return true;
  // Long opaque tokens carry digits; readable route names such as
  // "helm-registry-credentials" do not, so they keep their label.
  if (/^(?=.*\d)[A-Za-z0-9_-]{20,}$/.test(value)) return true;
  return false;
}

function formatWord(word: string) {
  const lower = word.toLowerCase();
  if (UPPERCASE_WORDS.has(lower)) return lower.toUpperCase();
  return lower;
}

// Routes whose path is not what the interface calls the page.
const SEGMENT_TITLES: Record<string, string> = {
  vulnkb: 'Vulnerabilities',
  helm: 'Helm charts',
  mcp: 'MCP',
  orgs: 'Organizations',
  status: 'Status pages',
};

function formatSegment(value: string) {
  if (SEGMENT_TITLES[value]) return SEGMENT_TITLES[value];
  const label = value.split(/[-_]+/).filter(Boolean).map(formatWord).join(' ');
  return label ? label[0].toUpperCase() + label.slice(1) : '';
}

/**
 * The first title of a route: its section, e.g. "Scans". Pages that show one
 * scan or image replace it with that name once it has loaded (see PageTitle).
 */
export function titleFromPathname(pathname: string) {
  if (pathname === '/scans/new') return `New scan | ${APP_NAME}`;
  if (pathname === '/scans/compare') return `Compare scans | ${APP_NAME}`;
  const segments = pathname.split('/').filter(Boolean);
  const section =
    segments[0] === 'admin' && segments[1] && !isIdentifierSegment(segments[1])
      ? segments[1]
      : segments[0];
  const label = section && !isIdentifierSegment(section) ? formatSegment(section) : '';
  return label ? `${label} | ${APP_NAME}` : APP_NAME;
}

export function buildMetadataForPathname(pathname: string): Metadata {
  return {
    title: titleFromPathname(pathname),
    description: DEFAULT_APP_DESCRIPTION,
  };
}
