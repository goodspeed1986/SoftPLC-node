export function isValidIpv4(value){const parts=String(value).split('.');return parts.length===4&&parts.every(p=>/^\d{1,3}$/.test(p)&&Number(p)>=0&&Number(p)<=255);}
