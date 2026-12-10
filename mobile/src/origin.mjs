function privateIpv4(host){
 const parts=host.split('.');
 if(parts.length!==4||parts.some(part=>!/^(?:0|[1-9]\d{0,2})$/.test(part)||Number(part)>255))return false;
 const [a,b]=parts.map(Number);
 return a===10||a===172&&b>=16&&b<=31||a===192&&b===168;
}

export function parseNasOrigin(value,allowHttp=false){
 const input=value.trim();
 if(!input||/[\s\\%\u0000-\u001f\u007f]/.test(input))throw new Error('请输入完整的 NAS 书库地址。');
 const address=/^[a-z][a-z\d+.-]*:\/\//i.test(input)?input:'https://'+input;
 const match=/^(https?):\/\/(\[[a-f\d:.]+\]|[a-z\d-]+(?:\.[a-z\d-]+)*)(?::(\d{1,5}))?\/?$/i.exec(address);
 if(!match)throw new Error('只填写书库地址和端口，不加登录信息、分享路径或参数。');
 const url=new URL(address);
 if(match[3]&&Number(match[3])===0)throw new Error('请输入有效的端口。');
 if(url.protocol==='http:'){
  if(!allowHttp)throw new Error('如确需在可信局域网使用 HTTP，请先确认下方选项。');
  if(!privateIpv4(match[2])||url.hostname!==match[2])throw new Error('HTTP 仅允许使用私有局域网 IPv4 地址。');
 }
 return url.origin;
}
