import { parseColor } from './tokens-core.js';

const byte = n=>Math.max(0,Math.min(255,Math.round(n)));
const hex = n=>byte(n).toString(16).padStart(2,'0').toUpperCase();

export function colorExpressions(value) {
  const rgba = parseColor(value);
  if (!rgba) return null;
  const [r,g,b,alpha] = rgba, rgb = [r,g,b].map(hex).join(''), a = hex(alpha*255);
  const unit = n=>Number((byte(n)/255).toFixed(5));
  return {
    CSS:'#'+rgb+(a==='FF'?'':a),
    SwiftUI:'Color(.sRGB, red: '+unit(r)+', green: '+unit(g)+', blue: '+unit(b)+', opacity: '+unit(alpha*255)+')',
    Compose:'Color(0x'+a+rgb+')',
    Flutter:'Color(0x'+a+rgb+')',
  };
}

// A deterministic sRGB starting point. Keep the source at 500, including alpha.
export function colorRamp(value) {
  const rgba = parseColor(value);
  if (!rgba) return [];
  return [50,100,200,300,400,500,600,700,800,900,950].map(step=>{
    const amount = Math.abs(step-500)/500;
    const rgb = rgba.slice(0,3).map(c=>hex(c*(1-amount)+(step<500 ? 255 : 0)*amount)).join('');
    return {step,value:'#'+rgb+(rgba[3]===1?'':hex(rgba[3]*255))};
  });
}
