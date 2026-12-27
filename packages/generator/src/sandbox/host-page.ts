import {ArtifactHost,type LibraryBundle,type HostEvent,type ArtifactTheme as ColorScheme} from '@wengu/runtime';
import type {Mode,ComponentManifest} from '../types.ts';
declare global {
  interface Window {
    wg: typeof wg;
    WG_CONFIG: { sandboxUrl: string };
  }
}

let libraries: Record<string, LibraryBundle> = {};
let host: ArtifactHost | null = null;
let events: Array<HostEvent & { t: number }> = [];

async function loadLibraries(ids: string[]) {
  for (const id of ids) {
    if (libraries[id]) continue;
    const r = await fetch(`/libs/${id}.json`);
    libraries[id] = (await r.json()) as LibraryBundle;
  }
}

const wg = {
  async mount(o: { manifest: ComponentManifest; source: string; props: Record<string, string>; mode: Mode; scheme: 'light' | 'dark' }) {
    host?.destroy();
    events = [];
    await loadLibraries(o.manifest.libraries);
    const slot = document.getElementById('slot')!;
    slot.replaceChildren();
    host = new ArtifactHost({
      container: slot,
      url:window.WG_CONFIG.sandboxUrl,
      artifact:{html:o.source,theme:o.scheme,seed:'verify',props:o.props,libraries:o.manifest.libraries.map(id=>libraries[id]!),phase:o.mode==='learn'?'reveal':'question',context:'verify',note:{front:'',back:'',ord:0,tags:[]}},
      hostCspCheck: 'enforce',
      onEvent: (e) => {
        events.push({ ...e, t: performance.now() });
        if (e.type === 'status') document.body.dataset.status = e.status;
      },
    });
  },
  setTheme(scheme: 'light' | 'dark') {
    host?.setTheme(scheme);
    document.body.dataset.scheme = scheme;
  },
  status: () => host?.status ?? 'none',
  events: () => events.map((e) => ({ ...e })),
  height: () => (host ? parseFloat(host.iframe.style.height) || null : null),
  destroy() {
    host?.destroy();
    host = null;
  },
};

window.wg = wg;
document.body.dataset.wg = 'ready';
