import { FRAME_BOOTSTRAP_JS } from "./generated/frame-bootstrap.ts";
import { FRAME_CSP } from "./frame/policy.ts";
export { FRAME_CSP };
export function buildFrameDocument(){
  return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+FRAME_CSP+'"><script>'+FRAME_BOOTSTRAP_JS.replace(/<\/script/gi,"<\\/script")+'</script>';
}
