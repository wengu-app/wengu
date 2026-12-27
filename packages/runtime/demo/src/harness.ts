import {ArtifactHost,type HostEvent,type ArtifactPhase,type HostOptions} from '../../src/index.ts';
import hostile from '../../components/test/hostile.js?raw';
export interface MountOptions {
 component?:string;html?:string;delivery?:'url-same-site'|'url-cross-site';
 props?:Record<string,unknown>;csp?:boolean;killOnNavigation?:boolean;hostCspCheck?:HostOptions["hostCspCheck"];
}
localStorage.setItem('secret','host-local-storage-secret');
document.cookie='secret=host-cookie-secret; SameSite=Lax';
const events: Array<HostEvent & { t: number }> = [];
const windowMessages: unknown[] = [];
const broadcasts: unknown[] = [];
const probes: number[] = [];
let host: ArtifactHost | null = null;

addEventListener('message', (e) => windowMessages.push(e.data));
new BroadcastChannel('wengu-test').onmessage = (e) => broadcasts.push(e.data);

// Input responsiveness probe: how late does the host's main thread see a click?
document.getElementById('probe')!.addEventListener('click', (e) => {
  probes.push(performance.now() - e.timeStamp);
});

// Frame pacing recorder.
let frames: number[] = [];
let recording = false;
const rafLoop = (t: number) => {
  if (recording) frames.push(t);
  requestAnimationFrame(rafLoop);
};
requestAnimationFrame(rafLoop);

const harness = {
  mount(o: MountOptions) {
    host?.destroy();
    events.length = 0;
    const slot = document.getElementById('slot')!;
    const html=o.html??(o.component==='hostile'?'<body><script type="module">'+hostile+'</script>':
      o.component==='busy'?'<p>Busy</p><script>setTimeout(()=>{while(true){}},300)</script>':'<p>Ready</p>');
    const url='http://'+(o.delivery==='url-same-site'?'localhost':'127.0.0.1')+':5174/sandbox.html'+
      (o.csp===false && o.delivery==='url-same-site'?'?control=1':'');
    host=new ArtifactHost({
      container:slot,url,artifact:{html,context:'review',phase:'question',theme:'light',props:o.props??{},seed:'test',note:{front:'front',back:'back',tags:[],ord:0}},
      killOnNavigation:o.killOnNavigation,hostCspCheck:o.hostCspCheck,
      onEvent: (e) => {
        events.push({ ...e, t: performance.now() });
        if (e.type === 'status') document.getElementById('status')!.textContent = e.status;
      },
    });
  },
  status: () => host?.status ?? 'none',
  events: () => events.map((e) => ({ ...e })),
  windowMessages: () => windowMessages.length,
  broadcasts: () => broadcasts.length,
  storage: () => ({ local: localStorage.getItem('secret'), cookie: document.cookie }),
  setPhase: (phase: ArtifactPhase) => host?.setPhase(phase),
  setTheme: (scheme: 'light' | 'dark') => host?.setTheme(scheme),
  iframeHeight: () => host?.iframe.style.height,
  kill: () => host?.kill('manual'),
  frameUrl: () => host?.iframe.src ?? null,
  /** Host-page CSPs delivered by <meta> (the dev server sends none as headers). */
  hostCsp: () => [...document.querySelectorAll('meta[http-equiv="Content-Security-Policy"]')].map((m) => m.getAttribute('content')),
  startRecording() {
    frames = [];
    probes.length = 0;
    recording = true;
  },
  stopRecording() {
    recording = false;
    return { frames: [...frames], probes: [...probes] };
  },
};

declare global {
  interface Window {
    harness: typeof harness;
  }
}
window.harness = harness;
document.getElementById('status')!.textContent = 'harness-ready';
