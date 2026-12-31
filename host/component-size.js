import { componentDevice, previewSize } from './components-core.js';
import { sleep } from './util.js';

// A ready bridge can precede the story's first render. Confirm each result before resizing.
export async function fitPreview(frame, resize, current = () => true) {
  if (!frame.bridge) return null;
  let previous, passes = 0;
  for (let attempt = 0; attempt < 15 && passes < 3 && current(); attempt++) {
    await sleep(180);
    if (!current()) return null;
    let size;
    try { size = previewSize(await frame.rpc('contentSize', {}, 1000)); } catch { return null; }
    if (!size) { previous = null; continue; }
    const key = size.join('x');
    if (key !== previous) { previous = key; continue; }
    const device = componentDevice(size);
    if (device.w === frame.device.w && device.h === frame.device.h) return size;
    resize(device);
    passes++;
    previous = null;
  }
  return current() && passes ? [frame.device.w, frame.device.h] : null;
}

export function resizePreview(frame, device, wrap) {
  Object.assign(frame.device, device);
  frame.outerW = frame.picW = device.w;
  frame.outerH = frame.picH = device.h;
  for (const element of [frame.screen, wrap]) {
    element.style.width = device.w + 'px';
    element.style.height = device.h + 'px';
  }
  frame.iframe.width = device.w;
  frame.iframe.height = device.h;
  if (frame.env) frame.sendEnv({...frame.env, device:{...frame.env.device, id:device.id, w:device.w, h:device.h}});
}
