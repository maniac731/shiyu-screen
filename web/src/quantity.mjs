// Storage stays numeric with at most three decimal places; fractions are presentation only.
export function parseQuantity(value) {
 const text=String(value??'').trim();
 if(!text)return null;
 let n;
 if(/^\d+(?:\.\d{1,3})?$/.test(text))n=Number(text);
 else {
  const match=text.match(/^(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)$/);
  if(!match||Number(match[3])===0)return NaN;
  n=Number(match[1]??0)+Number(match[2])/Number(match[3]);
 }
 return Number.isFinite(n)&&n<=999999.999&&Math.abs(n*1000-Math.round(n*1000))<0.00001?n:NaN;
}
export function formatQuantity(value){
 if(value==null)return '';
 const n=Number(value);if(!Number.isFinite(n))return '';
 const whole=Math.floor(n),part=Math.round((n-whole)*1000);
 const fraction={125:'1/8',250:'1/4',375:'3/8',500:'1/2',625:'5/8',750:'3/4',875:'7/8'}[part];
 return fraction?(whole?`${whole} ${fraction}`:fraction):String(n);
}
