import http from 'node:http';
import {randomBytes} from 'node:crypto';

export async function openHermesTools({list, call, active}) {
  const token = randomBytes(32).toString('hex');
  let closed = false;
  const server = http.createServer(async (request,response) => {
    const send = (status, body) => {
      response.writeHead(status, {'Content-Type':'application/json'});
      response.end(body === undefined ? undefined : JSON.stringify(body));
    };
    if (closed || !active()) return send(410,{error:'本轮已停止或过期'});
    if (request.headers.origin || request.headers.authorization !== 'Bearer ' + token ||
      request.headers.host !== '127.0.0.1:' + server.address().port) return send(403,{error:'未授权'});
    if (request.url !== '/mcp') return send(404,{error:'Not found'});
    if (request.method !== 'POST') return send(405,{error:'Method not allowed'});
    let packet;
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        if ((size += chunk.length) > 200000) return send(413,{error:'工具参数过大'});
        chunks.push(chunk);
      }
      packet = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!packet || packet.jsonrpc !== '2.0' || typeof packet.method !== 'string') throw Error();
    } catch { return send(400,{jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid request'}}); }
    const reply = result => send(200,{jsonrpc:'2.0',id:packet.id,result});
    if (packet.id == null) return send(202);
    if (packet.method === 'initialize') return reply({
      protocolVersion:'2025-03-26', capabilities:{tools:{}}, serverInfo:{name:'mxstudio',version:'1'},
      instructions:'通过 current_task 读取当前任务，通过 submit_result 交付；最终聊天回复无需 JSON。',
    });
    if (packet.method === 'ping') return reply({});
    if (packet.method === 'tools/list') return reply({tools:list()});
    if (packet.method !== 'tools/call') return send(200,{jsonrpc:'2.0',id:packet.id,
      error:{code:-32601,message:'Method not found'}});
    try {
      if (closed || !active()) throw Error('本轮已停止或过期');
      const value = await call(packet.params?.name,packet.params?.arguments ?? {});
      return reply({content:[{type:'text',text:JSON.stringify(value)}]});
    } catch (error) {
      return reply({isError:true,content:[{type:'text',text:error.message}]});
    }
  });
  server.requestTimeout = 30000;
  await new Promise((resolve,reject) => {
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  server.unref();
  return {
    config:{type:'http',name:'mxstudio',url:`http://127.0.0.1:${server.address().port}/mcp`,
      headers:[{name:'Authorization',value:'Bearer ' + token}]},
    close() {if (closed) return; closed = true; server.close(); server.closeAllConnections();},
  };
}
