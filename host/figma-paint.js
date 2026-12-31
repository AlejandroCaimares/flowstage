import { figmaColor } from './figma-core.js';

const number=n=>Math.round(n*10000)/10000;
const percent=n=>number(100*n)+'%';

// The first row of a Figma gradient transform maps normalized layer coordinates
// to stop positions. CSS uses the full projection of the box onto a unit axis.
export function cssGradient(paint,{w,h}) {
  const matrix=paint.gradientTransform, stops=paint.gradientStops;
  if(!Array.isArray(matrix) || matrix.length!==2 ||
    !matrix.every(row=>Array.isArray(row) && row.length===3 && row.every(Number.isFinite)) ||
    !Array.isArray(stops) || stops.length<2 || !(w>0 && h>0))return null;
  const [[a,b,x],[c,d,y]]=matrix;
  let start=0,span=1,head;
  if(paint.type==='GRADIENT_LINEAR') {
    span=Math.abs(a)+Math.abs(b);
    if(span<1e-8)return null;
    start=x+Math.min(0,a)+Math.min(0,b);
    const angle=(Math.atan2(a/w,-b/h)*180/Math.PI+360)%360;
    head='linear-gradient('+number(angle)+'deg';
  } else if(paint.type==='GRADIENT_RADIAL') {
    const det=a*d-b*c;
    if(Math.abs(det)<1e-8 || Math.abs(a*b+c*d)>1e-5)return null;
    const cx=((.5-x)*d-(.5-y)*b)/det, cy=((.5-y)*a-(.5-x)*c)/det;
    head='radial-gradient(ellipse '+percent(.5/Math.hypot(a,c))+' '+percent(.5/Math.hypot(b,d))+' at '+percent(cx)+' '+percent(cy);
  } else return null;
  const parts=[head];
  for(const stop of stops) {
    if(!stop?.color || !Number.isFinite(stop.position))return null;
    const color=figmaColor({...stop.color,a:(stop.color.a??1)*(paint.opacity??1)});
    if(!color)return null;
    parts.push(color+' '+percent((stop.position-start)/span));
  }
  return parts.join(', ')+')';
}

export function vectorModel(layer,ink,stroke) {
  if(!Array.isArray(layer.paths) || !layer.paths.length ||
    !layer.paths.every(p=>typeof p.data==='string' && /^[MmLlHhVvCcSsQqTtAaZzEe0-9+.,\s-]+$/.test(p.data)))return null;
  return {
    paths:layer.paths.map(p=>({d:p.data,rule:p.winding==='EVENODD'?'evenodd':'nonzero'})),
    fill:ink || 'none',stroke:stroke || 'none',
    weight:Number.isFinite(layer.strokeWeight)?layer.strokeWeight:1,
    cap:({ROUND:'round',SQUARE:'square'})[layer.cap] || 'butt',
    join:({ROUND:'round',BEVEL:'bevel'})[layer.join] || 'miter'
  };
}

// A picture saved in the project. Only names this importer writes are accepted.
export function cssImage(paint,{w,h}) {
  if(!/^images\/[a-f0-9]{40}\.(?:png|jpg|gif|webp)$/.test(paint.file))return null;
  const t=paint.transform, at=(position,size,repeat='no-repeat')=>({image:'url("./'+paint.file+'")',position,size,repeat});
  if(paint.mode==='FIT')return at('center','contain');
  if(paint.mode==='TILE' && paint.width>0 && paint.height>0) {
    const k=paint.scale>0?paint.scale:1;
    return at('0 0',number(paint.width*k)+'px '+number(paint.height*k)+'px','repeat');
  }
  // A cropped picture: the transform says which part of it the layer shows.
  if(paint.mode==='STRETCH' && t && Math.abs(t.m01)<1e-4 && Math.abs(t.m10)<1e-4 && t.m00>0 && t.m11>0)
    return at(number(-t.m02/t.m00*w)+'px '+number(-t.m12/t.m11*h)+'px',percent(1/t.m00)+' '+percent(1/t.m11));
  return at('center','cover');
}

const PATH=/^[MLQCZ0-9e.\s-]+$/;
export function outlinePath(paths) {
  if(!Array.isArray(paths) || !paths.length || !paths.every(p=>typeof p.data==='string' && PATH.test(p.data)))return null;
  return 'path('+(paths.every(p=>p.winding==='EVENODD')?'evenodd, ':'')+'"'+paths.map(p=>p.data).join('')+'")';
}
