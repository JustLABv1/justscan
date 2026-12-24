import type { RegistryWithHealth } from '@/lib/api';

function registryHost(url: string) {
  return url
    .replace(/^[a-z]+:\/\//i, '')
    .split('/')[0]
    .toLowerCase();
}

/** The configured registry that hosts an image reference, by its host name. */
export function matchRegistry(
  image: string,
  registries: RegistryWithHealth[]
): RegistryWithHealth | undefined {
  const first = image.trim().split('/')[0]?.toLowerCase() ?? '';
  const hasHost = image.includes('/') && (first.includes('.') || first.includes(':'));
  if (!hasHost) return undefined;
  return registries.find((registry) => registryHost(registry.url) === first);
}
