import https from 'node:https';
import { createHash } from 'node:crypto';
import { readFile,stat } from 'node:fs/promises';

/** @typedef {{caFile:string,certificateFile:string,keyFile:string,clientFingerprints:string[],operationConcurrency?:number}} Configuration */
/** @typedef {{keys:string[],limit?:number,execute:(input:Record<string,unknown>)=>Promise<unknown>}} Resource */

/** @param {string} path @param {boolean} secret */
async function material(path,secret) {
	const metadata=await stat(path);
	if(!metadata.isFile() || metadata.size>65536 || secret && process.platform!=='win32'
		&& (metadata.uid!==process.getuid?.() || (metadata.mode&0o077)!==0)) throw new Error('Internal TLS file is unavailable.');
	return readFile(path);
}

/** @param {import('node:http').ServerResponse} reply @param {number} status @param {unknown} data @param {string} [error] */
function response(reply,status,data,error) {
	reply.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});
	reply.end(JSON.stringify(error
		? {status:'error',responseCode:status,error:{code:error,message:'The internal operation could not be completed.',details:[]}}
		: {status:'success',responseCode:status,data}));
}

/**
 * @param {Configuration} configuration
 * @param {Record<string,Resource>} resources
 * @param {Map<string,number>} errors
 * @param {(error:unknown)=>string} errorCode
 */
export async function createMutualTlsService(configuration,resources,errors,errorCode) {
	const fingerprints=new Set(configuration.clientFingerprints);
	if(!fingerprints.size || fingerprints.size>8 || [...fingerprints].some(value=>!/^[a-f0-9]{64}$/.test(value)))throw new Error('Invalid internal TLS client configuration.');
	const concurrency=configuration.operationConcurrency??4;
	if(!Number.isInteger(concurrency) || concurrency<1 || concurrency>32)throw new Error('Invalid internal operation concurrency.');
	const [ca,cert,key]=await Promise.all([material(configuration.caFile,false),material(configuration.certificateFile,false),material(configuration.keyFile,true)]);
	let active=0;
	/** @type {import('node:https').Server} */let server;
	try {
		server=https.createServer({ca,cert,key,minVersion:'TLSv1.3',requestCert:true,rejectUnauthorized:true,maxHeaderSize:8192,requestTimeout:5000,headersTimeout:5000},(request,reply)=>{
			void handle(request,reply).catch(()=>{if(!reply.headersSent)response(reply,503,null,'STORE_UNAVAILABLE');else reply.destroy();});
		});
	} finally {key.fill(0);}
	server.on('tlsClientError',()=>{});
	/** @param {import('node:http').IncomingMessage} request @param {import('node:http').ServerResponse} reply */
	async function handle(request,reply) {
		const socket=/** @type {import('node:tls').TLSSocket} */(request.socket);
		const peer=socket.getPeerCertificate();
		if(!socket.authorized || !peer.raw || !fingerprints.has(createHash('sha256').update(peer.raw).digest('hex'))) {
			response(reply,403,null,'MACHINE_AUTHENTICATION_REQUIRED');request.resume();return;
		}
		const definition=request.url && Object.hasOwn(resources,request.url)?resources[request.url]:null;
		if(!definition || request.method!=='POST'){response(reply,404,null,'NOT_FOUND');request.resume();return;}
		if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers['content-type']??'')){response(reply,400,null,'STORE_INVALID_REQUEST');request.resume();return;}
		let length=0;
		/** @type {Buffer[]} */const chunks=[];
		const timer=setTimeout(()=>request.destroy(),5000);
		try {
			for await(const chunk of request){
				length+=chunk.length;
				if(length>(definition.limit??16384)){response(reply,413,null,'PAYLOAD_TOO_LARGE');request.destroy();return;}
				chunks.push(chunk);
			}
		} finally {clearTimeout(timer);}
		const bytes=Buffer.concat(chunks);
		/** @type {Record<string,unknown>} */let input;
		try {
			input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
			if(!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).some(key=>!definition.keys.includes(key)))throw new Error();
		} catch {response(reply,400,null,'STORE_INVALID_REQUEST');return;}
		finally {bytes.fill(0);for(const chunk of chunks)chunk.fill(0);}
		if(active>=concurrency){response(reply,503,null,'STORE_UNAVAILABLE');return;}
		active++;
		try {response(reply,200,await definition.execute(input));}
		catch(error){
			const candidate=errorCode(error);
			const code=errors.has(candidate)?candidate:'STORE_UNAVAILABLE';
			response(reply,errors.get(code)??503,null,code);
		} finally {active--;}
	}
	return server;
}
