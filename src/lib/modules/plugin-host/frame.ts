/**
 * The only script of the frame plugins run in: starts the worker with the
 * plugin's code. The policies of the app (src-tauri/tauri.conf.json) and of
 * the web version (scripts/build-web.ts) allow it by its hash, which
 * plugin-host.test.ts checks. One line, so that line endings cannot change it.
 */
export const FRAME_SCRIPT =
	"addEventListener('message',(e)=>{if(e.source!==parent)return;const[port,status]=e.ports;const w=new Worker(URL.createObjectURL(new Blob([e.data],{type:'text/javascript'})));w.onerror=(x)=>status.postMessage({error:x.message||'The plugin could not start.',line:x.lineno});w.postMessage(null,[port])},{once:true})";
export const FRAME_HASH = 'sha256-kxxuzct6piTDU/ZEYzGW7qVGdlxqIuvn4KyuDfrDKAQ=';
