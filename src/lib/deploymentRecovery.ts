// Open tabs can retain references to chunks removed when production moves to a new build.
let recovery: Promise<void> | undefined;

export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|unable to preload css|loading chunk .* failed/i.test(message);
}

export function recoverUpdatedDeployment(): Promise<void> {
  return recovery ??= checkForNewBuild().catch(() => undefined).finally(() => { recovery = undefined; });
}

async function checkForNewBuild() {
  const current = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute('src');
  if (!current) return;

  const key = 'pulseflow-recovered-build';
  if (sessionStorage.getItem(key) === current) return;
  const response = await fetch(window.location.href, { cache: 'no-store' });
  if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) return;
  const html = new DOMParser().parseFromString(await response.text(), 'text/html');
  const deployed = html.querySelector('script[type="module"][src]')?.getAttribute('src');
  if (!deployed || deployed === current) return;

  sessionStorage.setItem(key, current);
  window.location.reload();
}
