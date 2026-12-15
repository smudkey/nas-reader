export const connectionModes=['lan','tailscale','https','public'];

function ipv4(host){
 const parts=host.split('.');
 if(parts.length!==4||parts.some(part=>!/^(?:0|[1-9]\d{0,2})$/.test(part)||Number(part)>255))return '';
 const [a,b,c]=parts.map(Number);
 if(a===10||a===172&&b>=16&&b<=31||a===192&&b===168)return 'lan';
 if(a===100&&b>=64&&b<=127)return 'tailscale';
 if(a===0||a===127||a>=224||a===169&&b===254||a===198&&(b===18||b===19)||
    a===192&&b===0&&(c===0||c===2)||a===198&&b===51&&c===100||a===203&&b===0&&c===113)return '';
 return 'public';
}

export function parseNasOrigin(value,policy=false){
 const input=value.trim();
 if(!input||/[\s\\%\u0000-\u001f\u007f]/.test(input))throw new Error('请输入完整的 NAS 书库地址。');
 // Boolean callers are the legacy LAN-only policy (also used by iOS).
 const explicit=typeof policy==='string';
 if(explicit&&!connectionModes.includes(policy))throw Error('请选择连接方式。');
 const scheme=explicit&&policy!=='https'?'http':'https';
 const address=/^[a-z][a-z\d+.-]*:\/\//i.test(input)?input:scheme+'://'+input;
 const match=/^(https?):\/\/(\[[a-f\d:.]+\]|[a-z\d-]+(?:\.[a-z\d-]+)*)(?::(\d{1,5}))?\/?$/i.exec(address);
 if(!match)throw new Error('只填写书库地址和端口，不加登录信息、分享路径或参数。');
 if(match[3]&&(+match[3]===0||+match[3]>65535))throw new Error('端口应为 1 至 65535。');
 let url;
 try{url=new URL(address);}catch{throw Error('请输入有效的 NAS 地址。');}
 const host=url.hostname;
 if(!host.startsWith('[')&&(host!==match[2].toLowerCase()||host.split('.').some(s=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s))))throw Error('主机名或 IP 格式不正确。');
 if(explicit&&url.protocol!==scheme+':')throw Error('地址协议与所选方式不同，请切换连接方式。');
 if(url.protocol==='https:')return url.origin;
 const kind=ipv4(host);
 if(!policy)throw Error('请先选择允许 HTTP 的连接方式。');
 if(policy==='tailscale'){
  if(kind==='tailscale'||host.startsWith('[fd7a:115c:a1e0:')||host.endsWith('.ts.net')||
    /^[a-z0-9-]+$/.test(host)&&/[a-z]/.test(host)&&host!=='localhost')return url.origin;
  throw Error('请填写 NAS 的 Tailscale IP 或 MagicDNS 名称。');
 }
 if(policy==='public'){
  if(kind==='public'||/^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/.test(host)&&!/\.(?:local|localhost|lan|internal|ts\.net|home\.arpa)$/.test(host))return url.origin;
  throw Error('请填写公网 IPv4 地址或域名；专网地址请切换连接方式。');
 }
 if(kind!=='lan')throw Error('家庭局域网仅支持私有 IPv4 地址。使用 Tailscale 请切换连接方式。');
 return url.origin;
}
